import { uiText } from './i18n.js';
// Hi-Storia Studio — biblioteca sonora: catalogo ricercabile, anteprima,
// importazione e gestione dei suoni propri, provenienza e licenze.
//
// MATERIALE e USO sono distinti:
//   il materiale è il file audio con le sue informazioni (titolo, nome del file
//   originale, durata, formato, impronta, categoria CONSIGLIATA, ripetibilità
//   tecnica in ciclo, provenienza, autori, licenza). Vive nella biblioteca
//   (IndexedDB, record «smp-<id>») o nel catalogo di Hi-Storia;
//   l'uso è un'indicazione della Partitura o una clip del Montaggio che lo cita
//   («sample:<id>») con la sua FUNZIONE (effetto o ambiente), posizione, tagli,
//   volume, dissolvenze. Lo stesso materiale si usa più volte, in tracce
//   diverse, senza copiare il file; la funzione la sceglie chi monta.
//
// Origine dei suoni (chi l'ha fatto e con quale licenza):
//   sintetico     generato da scripts/make-samples.mjs (CC0)
//   registrazione registrazione reale di terzi con licenza verificata
//   tuo           importato dall'utente (resta in questo browser e nei
//                 progetti .zip che lo usano); le informazioni le dichiara
//                 chi lo importa: il programma non le verifica
// Natura (che cosa documenta, sempre visibile):
//   sintetico      suono generato: evoca, non documenta
//   documentaria   registrazione di un evento reale (luogo e data se noti)
//   ricostruzione  suono ricreato per rappresentarne un altro (es. effetti di scena)
//   propria        suono importato dagli autori del progetto
//
// Duplicati: impronta SHA-256 del contenuto binario (calcolata in locale).
// Riconosce solo file identici byte per byte: lo stesso suono ricodificato
// ha un'impronta diversa e non viene riconosciuto.

import { S, $, h, esc, core, sicon, icon, store, A, M, previewSample, stopPreview, fetchBytes, download, hooks, catalogEntries, allProjects, keyboardAt, leaveDialog } from './shared.js';

export const NATURE = { sintetico: uiText('Sintetico'), documentaria: uiText('Registrazione documentaria'), ricostruzione: uiText('Ricostruzione sonora'), propria: uiText('Suono tuo') };
const NATURE_HINT = {
  sintetico: uiText("Generato al computer: evoca l'atmosfera, non documenta un luogo o un'epoca."),
  documentaria: uiText('Registrazione di un evento reale: controlla luogo e data prima di usarla come testimonianza.'),
  ricostruzione: uiText('Suono reale ricreato per rappresentarne un altro (come negli effetti di scena).'),
  propria: uiText('Importato da te.')
};
const natureOf = s => s.nature || (s.origin === 'tuo' ? 'propria' : s.origin === 'sintetico' ? 'sintetico' : 'documentaria');
// Il tipo «Tuoi» è già la scheda «Suoni tuoi»: qui solo la natura dei materiali.
const TYPES = [['', uiText('Ogni natura')], ['documentaria', uiText('Documentarie')], ['ricostruzione', uiText('Ricostruzioni')], ['sintetico', uiText('Sintetici')]];
// Effetti e Ambienti filtrano per categoria CONSIGLIATA: qualsiasi suono si può usare con qualsiasi funzione.
const CATS = [['tutti', uiText('Tutti')], ['effetto', uiText('Effetti')], ['ambiente', uiText('Ambienti')], ['tuoi', uiText('Suoni tuoi')]];

/** Funzioni narrative (la spiegazione compare dove si sceglie). */
export const FUNCTION_HINT = {
  effetto: uiText('Effetto: un evento sonoro inserito in un momento della narrazione (può durare anche a lungo).'),
  ambiente: uiText('Ambiente: un suono che accompagna o caratterizza un tratto della narrazione.')
};

// ------------------------------------------------------------------ provenienza e licenze
/** Licenze più comuni. La licenza è DICHIARATA da chi importa: il programma non la verifica. */
export const LICENSES = [
  ['', uiText('Non specificata')],
  ['propria', uiText('Registrazione originale / materiale proprio')],
  ['CC0', uiText('CC0 (nessun diritto riservato)')],
  ['PD', uiText('Pubblico dominio')],
  ['CC BY', uiText('CC BY (attribuzione)')],
  ['CC BY-SA', uiText('CC BY-SA (attribuzione, condividi allo stesso modo)')],
  ['CC BY-NC', uiText('CC BY-NC (attribuzione, non commerciale)')],
  ['CC BY-NC-SA', 'CC BY-NC-SA'],
  ['CC BY-ND', uiText('CC BY-ND (attribuzione, non opere derivate)')],
  ['CC BY-NC-ND', 'CC BY-NC-ND'],
  ['altra', uiText('Altra licenza o autorizzazione')]
];
/** Provenienza: da dove viene il materiale (non è una licenza). */
export const PROVENANCE = [
  ['', uiText('Non specificata')],
  ['registrazione-propria', uiText('Registrato da noi')],
  ['archivio', uiText('Archivio o sito di suoni')],
  ['persona', uiText('Fornito da un\'altra persona o ente')],
  ['altro', uiText('Altro')]
];
const labelOf = (list, v) => (list.find(([k]) => k === v) || [null, v || ''])[1];
/** Testo della licenza di un materiale (catalogo: come nel catalogo; tuoi: dichiarata). */
export function licenseText(s) {
  if (!s) return '';
  if (s.origin !== 'tuo') return s.license || '';
  if (!s.license) return '';
  if (s.license === 'propria') return uiText('materiale proprio');
  if (s.license === 'altra') return s.licenseOther || uiText('altra licenza o autorizzazione');
  return [s.license, s.licenseVersion].filter(Boolean).join(' ');
}
/** Informazioni essenziali che mancano (per i crediti): autore e licenza. */
export function missingInfo(s) {
  if (!s || s.origin !== 'tuo') return [];
  const out = [];
  if (!String(s.author || '').trim() && s.license !== 'propria') out.push(uiText('autore'));
  if (!s.license) out.push(uiText('licenza'));
  if (!String(s.sourceName || '').trim() && !String(s.source || '').trim() && s.provenance !== 'registrazione-propria') out.push(uiText('fonte'));
  return out;
}

// ------------------------------------------------------------------ suoni propri (IndexedDB)
const USER_FIELDS = ['title', 'fileName', 'category', 'loopable', 'author', 'provenance', 'sourceName', 'source', 'license', 'licenseVersion', 'licenseUrl', 'licenseOther', 'attribution', 'notes', 'hidden', 'sha256', 'size'];
/** Record → materiale. Nessuna informazione inventata: i campi mancanti restano vuoti. */
const fromRecord = r => ({
  id: r.id.replace(/^smp-/, ''), title: r.title || r.name || uiText('Suono'), fileName: r.fileName || '', category: r.category || '',
  duration: r.duration, mime: r.mime || (r.blob && r.blob.type) || '', size: r.size ?? (r.blob ? r.blob.size : undefined), sha256: r.sha256 || '',
  origin: 'tuo', nature: 'propria', loopable: !!r.loopable, hidden: !!r.hidden, created: r.created,
  author: r.author || '', provenance: r.provenance || '', sourceName: r.sourceName || '', source: r.source || '',
  license: r.license || '', licenseVersion: r.licenseVersion || '', licenseUrl: r.licenseUrl || '', licenseOther: r.licenseOther || '',
  attribution: r.attribution || '', notes: r.notes || '', tags: []
});

export async function loadUserSamples() {
  try {
    const recs = (await store.listAudio()).filter(a => a.kind === 'user-sample');
    S.userSamples = recs.map(fromRecord);
  } catch (e) { S.userSamples = []; }
}

async function sha256(blob) {
  const hsh = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(hsh)].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Impronte dei suoni propri; quelle mancanti (importati prima) si calcolano una volta e si salvano. */
async function userFingerprints() {
  const recs = (await store.listAudio()).filter(a => a.kind === 'user-sample');
  for (const r of recs) {
    if (r.sha256 || !r.blob) continue;
    try { r.sha256 = await sha256(r.blob); r.size = r.blob.size; await store.putAudio(r); } catch (e) { /* resta senza impronta */ }
  }
  return recs;
}

/** Aggiorna le informazioni di un suono proprio (il file non cambia, i riferimenti restano). */
export async function updateUserSample(id, patch) {
  const r = await store.getAudio('smp-' + id);
  if (!r || r.kind !== 'user-sample') throw new Error(uiText('suono non trovato'));
  for (const k of USER_FIELDS) if (k in patch) r[k] = patch[k];
  if ('title' in patch) r.name = patch.title; // compatibilità con le versioni precedenti
  await store.putAudio(r);
  await loadUserSamples();
}

/**
 * Piccola finestra di conferma con due scelte; risolve true / false. firm: si chiude solo con i suoi pulsanti. Compare
 * da sola, mentre si fa altro: con un clic fuori, o con Esc premuto per un altro motivo, si perderebbe qualcosa.
 * ofDoc: chiede di cambiare il documento che si vede; se se ne apre un altro si chiude, e la risposta è no.
 */
export function ask({ title, text, ok, cancel = uiText('Annulla'), danger = false, firm = false, ofDoc = false }) {
  return new Promise(resolve => {
    const back = document.activeElement;
    // Alla chiusura il fuoco torna dov'era (per esempio nella Biblioteca), così Esc e Tab continuano a funzionare.
    const no = () => close(false);
    if (ofDoc) document.addEventListener('hsw:doc', no);
    const close = v => { document.removeEventListener('hsw:doc', no); dlg.remove(); if (back && back.isConnected && back.focus) back.focus({ preventScroll: true }); else { const lib = $('#hsLibrary .modal-content'); if (lib) { lib.tabIndex = -1; lib.focus({ preventScroll: true }); } } resolve(v); };
    const okBtn = h('button', { type: 'button', class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), id: 'hsAskOk', onclick: () => close(true) }, ok);
    const dlg = h('div', { class: 'modal open hs-ask', id: 'hsAsk', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'hsAskTitle', 'aria-describedby': 'hsAskText' },
      h('div', { class: 'modal-backdrop', onclick: () => { if (!firm) close(false); } }),
      h('div', { class: 'modal-content' },
        h('div', { class: 'modal-header' }, h('h3', { id: 'hsAskTitle' }, title)),
        h('div', { class: 'modal-body' }, h('div', { id: 'hsAskText', class: 'hs-ask-text' }, ...(Array.isArray(text) ? text : [h('p', {}, text)]))),
        h('div', { class: 'modal-footer' }, cancel ? h('button', { type: 'button', class: 'btn btn-secondary', id: 'hsAskCancel', onclick: () => close(false) }, cancel) : null, okBtn)));
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); if (!firm) close(false); } });
    document.getElementById('app').append(dlg);
    setTimeout(() => okBtn.focus(), 20);
  });
}

/**
 * Importa un file audio nella biblioteca (non nella composizione).
 * Duplicati (stesso contenuto binario, SHA-256):
 *   stesso nome  → si riusa il materiale esistente (rimesso in biblioteca se era stato rimosso);
 *   nome diverso → si chiede se usare quello già presente (nessuna copia del file);
 *   stesso nome ma contenuto diverso → nuovo materiale, con un titolo distinto.
 * Restituisce { id, reused, renamedFrom } oppure null se si annulla. Nulla viene
 * scritto se la lettura del file non riesce o se si annulla.
 * category: categoria CONSIGLIATA ('effetto' | 'ambiente' | '' = non indicata).
 */
export async function importUserSample(file, category = '') {
  if (file.size > 60 * 1024 * 1024) throw new Error(uiText('il file è troppo grande (massimo 60 MB)'));
  let duration;
  try { duration = await A.decodeDuration(file); } catch (e) { throw new Error(uiText('il browser non riesce a leggere questo file audio')); }
  const sha = await sha256(file);
  const recs = await userFingerprints();
  const same = recs.find(r => r.sha256 === sha);
  if (same) {
    const existing = fromRecord(same);
    const sameName = (same.fileName || '') === file.name;
    if (!sameName) {
      const ok = await ask({ title: uiText('Questo suono è già nella tua Biblioteca'), text: uiText`«${file.name}» ha lo stesso contenuto di «${existing.title}»${same.fileName ? uiText` (file «${same.fileName}»)` : ''}${existing.hidden ? uiText(', rimosso dalla Biblioteca ma conservato') : ''}. Vuoi utilizzarlo? Non verrà creata una copia del file.`, ok: uiText`Usa «${existing.title}»` });
      if (!ok) return null;
    }
    if (same.hidden) { same.hidden = false; await store.putAudio(same); }
    await loadUserSamples();
    return { id: existing.id, reused: true, sameName };
  }
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || uiText('Suono');
  const homonym = recs.some(r => (r.fileName || '') === file.name || (r.title || r.name) === base);
  const title = homonym ? `${base} (${recs.filter(r => (r.title || r.name || '').replace(/ \(\d+\)$/, '') === base).length + 1})` : base;
  const id = M.uid('u');
  await store.putAudio({ id: 'smp-' + id, docId: null, blob: file, mime: file.type || 'audio/*', duration, name: title, title, fileName: file.name, size: file.size, sha256: sha, kind: 'user-sample', category: category || '', loopable: false, created: Date.now() });
  await loadUserSamples();
  return { id, reused: false, homonym };
}

// ------------------------------------------------------------------ recupero dei materiali perduti
/**
 * Confronta un file con un materiale perduto (project.missingMaterials): corrisponde solo se
 * l'impronta SHA-256 è identica a quella del file originale. Il nome non conta mai.
 * Non scrive nulla. Restituisce { match, sha, existing } — existing è il suono già presente
 * nella Biblioteca con lo stesso contenuto (da riusare, senza copie), se c'è.
 */
export async function recoverCheck(file, m) {
  if (!m.sha256) return { match: false, reason: 'senza-impronta' };
  const sha = await sha256(file);
  if (sha !== m.sha256) return { match: false, sha, reason: 'contenuto-diverso' };
  const same = (await userFingerprints()).find(r => r.sha256 === sha);
  return { match: true, sha, existing: same ? fromRecord(same) : null };
}
/**
 * Aggiunge alla Biblioteca il file recuperato (dopo recoverCheck e la conferma). Tiene
 * l'identificativo originale se è libero, così clip e indicazioni ritrovano i riferimenti
 * di allora; titolo e categoria consigliata sono quelli dell'archivio (non inventati), il
 * nome del file è quello reimportato; nessuna licenza (quella degli archivi di allora non
 * era dichiarata da chi aveva importato il suono).
 */
export async function storeRecovered(file, m, sha) {
  let duration;
  try { duration = await A.decodeDuration(file); } catch (e) { throw new Error(uiText('il browser non riesce a leggere questo file audio')); }
  const id = (await store.getAudio('smp-' + m.id)) ? M.uid('u') : m.id;
  await store.putAudio({ id: 'smp-' + id, docId: null, blob: file, mime: file.type || 'audio/*', duration, name: m.title, title: m.title, fileName: file.name, size: file.size, sha256: sha, kind: 'user-sample', category: m.category || '', loopable: false, created: Date.now(), recovered: true });
  await loadUserSamples();
  return id;
}

// ------------------------------------------------------------------ utilizzi e rimozione
const refersTo = (p, id) => (p.cues || []).some(c => c.sample === id) || (p.freeClips || []).some(f => f.source === 'sample:' + id);
/**
 * Dove è usato un materiale: progetti locali (indicazioni e clip) e, per il
 * progetto aperto, l'indicazione che si sta scrivendo e annulla/ripeti della
 * sessione, sia del Montaggio sia della Partitura (held: operate in score.js).
 * Se la lettura non riesce, il conteggio non è affidabile (reliable: false) e
 * nulla verrà cancellato.
 */
export async function usageOf(id) {
  try {
    const projects = (await allProjects()).map(p => (S.project && p.docId === S.project.docId ? S.project : p));
    if (S.project && !projects.some(p => p.docId === S.project.docId)) projects.push(S.project);
    const used = projects.filter(p => refersTo(p, id));
    const draft = !!S.editingCue && S.editingCue.sample === id;
    const history = [...S.montage.undo, ...S.montage.redo].flatMap(s => [s.from, s.to]).some(j => j.includes('"' + id + '"') || j.includes('sample:' + id))
      || [...S.ops.undo, ...S.ops.redo].flatMap(op => op.held).some(p => refersTo(p, id));
    const docs = (core && core.docs && core.docs.list) ? core.docs.list : [];
    return { reliable: true, projects: used.length, names: used.map(p => ((docs.find ? docs.find(d => d.id === p.docId) : null) || {}).title).filter(Boolean), draft, history };
  } catch (e) { return { reliable: false, projects: 0, names: [], draft: false, history: false }; }
}

/**
 * Elimina un suono proprio dalla biblioteca. Se è usato (in un progetto locale,
 * nell'indicazione che si sta scrivendo, nella cronologia di annulla/ripeti, o se
 * non si può verificare) viene solo tolto dall'elenco: i dati restano per i
 * progetti che lo usano. Altrimenti, dopo conferma, il file viene cancellato da
 * questo browser.
 */
export async function removeUserSample(id) {
  const s = (S.userSamples || []).find(x => x.id === id);
  if (!s) return null;
  const u = await usageOf(id);
  if (!u.reliable || u.projects || u.draft || u.history) {
    const where = !u.reliable ? uiText('Non è stato possibile verificare dove è usato') : u.projects ? uiText`Questo suono è utilizzato in ${u.projects === 1 ? uiText('1 progetto') : u.projects + uiText(' progetti')}${u.names.length ? ` (${u.names.join(', ')})` : ''}` : u.draft ? uiText('Questo suono è scelto nell\'indicazione che stai scrivendo') : uiText('Questo suono compare nella cronologia di annulla/ripeti della Partitura o del Montaggio');
    const ok = await ask({ title: uiText`Rimuovere «${s.title}» dalla Biblioteca?`, text: uiText`${where}. Puoi rimuoverlo dalla Biblioteca, ma verrà conservato nei progetti che lo utilizzano: le clip continueranno a suonare. Potrai rimetterlo nella Biblioteca da «Suoni tuoi».`, ok: uiText('Rimuovi dalla Biblioteca') });
    if (!ok) return null;
    await updateUserSample(id, { hidden: true });
    return 'hidden';
  }
  const ok = await ask({ title: uiText`Eliminare «${s.title}»?`, text: uiText('Non è usato in nessun progetto di questo browser. Il file verrà eliminato definitivamente da questo browser (i progetti .vove già esportati ne conservano una copia).'), ok: uiText('Elimina definitivamente'), danger: true });
  if (!ok) return null;
  await store.deleteAudio('smp-' + id);
  await loadUserSamples();
  return 'deleted';
}

/** Scarica il file originale, con il suo nome (il titolo leggibile non lo cambia). */
export async function downloadOriginal(id) {
  const r = await store.getAudio('smp-' + id);
  if (!r || !r.blob) throw new Error(uiText('file non disponibile'));
  download(r.blob, r.fileName || ((r.title || r.name || 'suono') + '.' + ((r.mime || '').split('/')[1] || 'audio')));
}

// ------------------------------------------------------------------ biblioteca
const fmtSize = b => (b == null ? '—' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} kB` : `${(b / 1048576).toFixed(1).replace('.', uiText(','))} MB`);
const fmtFormat = s => { const m = (s.mime || '').split(';')[0]; const ext = (s.fileName || s.file || '').split('.').pop(); return (m.replace(/^audio\//, '').replace(/^x-/, '').toUpperCase() || '') + (ext && !m.includes(ext) ? ` (.${ext})` : '') || '—'; };
const catLabel = c => (c === 'ambiente' ? uiText('consigliato come ambiente') : c === 'effetto' ? uiText('consigliato come effetto') : uiText('categoria non indicata'));

/**
 * Apre la biblioteca.
 *   onPick(sample, fn)  suono scelto; fn = funzione scelta ('effetto' | 'ambiente') in modalità «aggiungi»
 *   category            filtro iniziale ('effetto' | 'ambiente' | null)
 *   mode                'pick' (completa un'indicazione: la funzione è già decisa),
 *                       'add' (suono aggiunto nel Montaggio: si sceglie la funzione),
 *                       'browse' (solo consultazione e gestione)
 *   cueLabel            descrizione dell'indicazione da completare (modalità 'pick')
 *   info                id di un materiale da mostrare subito nella sua scheda
 */
export function openLibrary({ category = null, onPick, pickLabel = uiText('Scegli'), mode = onPick ? 'pick' : 'browse', cueLabel = '', info = null } = {}) {
  closeLibrary();
  let cat = category || 'tutti', q = '', type = '', as = 'consigliato', detail = info, showHidden = false;
  const dlg = h('div', { class: 'modal open hs-library', id: 'hsLibrary', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsLibraryTitle' });
  dlg.back = keyboardAt();
  const main = h('div', { class: 'hs-lib-main' });
  const fileInput = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.oga,.flac,.m4a,.webm', hidden: true });
  const status = h('p', { class: 'hs-status', role: 'status', id: 'hsLibStatus' });
  const setStatus = (msg, kind = '') => { status.textContent = msg; status.className = 'hs-status ' + kind; };
  const search = h('input', { type: 'search', class: 'hs-lib-search', placeholder: uiText('Cerca: campana, passi, pioggia…'), 'aria-label': uiText('Cerca nella biblioteca') });
  search.addEventListener('input', () => { q = search.value; render(); });
  const typeSel = h('select', { class: 'hs-lib-type', 'aria-label': uiText('Natura del suono'), onchange: e => { type = e.target.value; render(); } }, ...TYPES.map(([v, l]) => h('option', { value: v }, l)));
  const fnFor = s => (as === 'consigliato' ? (s.category === 'ambiente' ? 'ambiente' : 'effetto') : as);

  // Ricerca e natura restano fisse (il fuoco non si perde scrivendo); il resto si ridisegna.
  const filters = h('div', { class: 'hs-lib-filters' }, search, typeSel);
  const dyn = h('div', { class: 'hs-lib-dyn' });
  main.append(filters, dyn);
  const render = () => {
    // Se il fuoco era in un elemento che sta per essere ridisegnato, resta nella finestra (Esc continua a chiuderla).
    const lost = dyn.contains(document.activeElement);
    if (lost) { const mc = dlg.querySelector('.modal-content'); if (mc) { mc.tabIndex = -1; mc.focus({ preventScroll: true }); } }
    dyn.innerHTML = '';
    filters.hidden = !!detail;
    if (detail) { dyn.append(infoView(detail)); return; }
    const tabs = h('div', { class: 'hs-lib-tabs', role: 'tablist', 'aria-label': uiText('Categorie') },
      ...CATS.map(([k, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(cat === k), class: cat === k ? 'active' : '', title: k === 'effetto' || k === 'ambiente' ? uiText`Suoni consigliati come ${k === 'effetto' ? uiText('effetto') : uiText('ambiente')}: puoi comunque usarli con l'altra funzione` : null, onclick: () => { cat = k; render(); } }, label)));
    const words = M.normText(q).toLowerCase().split(' ').filter(Boolean);
    const pool = [...catalogEntries(), ...S.userSamples.filter(s => !s.hidden)];
    const items = pool.filter(s =>
      (cat === 'tutti' || (cat === 'tuoi' ? s.origin === 'tuo' : s.category === cat)) && (!type || natureOf(s) === type) &&
      words.every(w => M.normText([s.title, s.fileName || '', s.category, s.category === 'effetto' ? uiText('effetto') : s.category === 'ambiente' ? uiText('ambiente') : '', NATURE[natureOf(s)], s.place || '', s.year || '', s.author || '', ...(s.tags || [])].join(' ')).toLowerCase().includes(w)));
    // Suoni propri con lo stesso contenuto (importati prima del riconoscimento): segnalati, mai uniti da soli.
    const twins = new Map();
    for (const s of S.userSamples) if (s.sha256) twins.set(s.sha256, [...(twins.get(s.sha256) || []), s]);
    const list = h('ul', { class: 'hs-lib-list', role: 'list' });
    if (!items.length) list.append(h('li', { class: 'hs-lib-empty' }, cat === 'tuoi' ? uiText('Non hai ancora importato suoni.') : uiText('Nessun suono trovato.')));
    for (const s of items) {
      const own = s.origin === 'tuo';
      const twin = own && s.sha256 ? (twins.get(s.sha256) || []).filter(x => x.id !== s.id) : [];
      const miss = missingInfo(s);
      const fn = fnFor(s);
      list.append(h('li', { class: 'hs-lib-item' + (own ? ' hs-lib-own' : ''), 'data-sample': s.id },
        h('button', { type: 'button', class: 'hs-mini hs-lib-play', title: uiText('Ascolta'), 'aria-label': uiText`Ascolta ${s.title}`, html: sicon('play'), onclick: () => previewSample(s.id) }),
        h('div', { class: 'hs-lib-info' },
          h('strong', {}, s.title),
          h('span', {}, `${s.duration.toFixed(1)} s · ${catLabel(s.category)}${s.loopable ? uiText(' · ripetibile in ciclo') : ''} · `,
            h('span', { class: `hs-origin hs-origin-${s.origin} hs-nature-${natureOf(s)}`, title: NATURE_HINT[natureOf(s)] }, own ? uiText('Importato da te') : NATURE[natureOf(s)])),
          s.place || s.year ? h('span', { class: 'hs-lib-place' }, [s.place, s.year].filter(Boolean).join(', ')) : null,
          s.context && !own && s.origin !== 'sintetico' ? h('span', { class: 'hs-lib-context' }, s.context) : null,
          own
            ? h('span', { class: 'hs-lib-license' }, licenseText(s) ? uiText`Licenza dichiarata: ${licenseText(s)}` : uiText('Licenza non specificata'), miss.length ? h('em', { class: 'hs-lib-missing' }, uiText` · da completare: ${miss.join(', ')}`) : null)
            : h('span', { class: 'hs-lib-license' }, `${s.author || ''} · ${s.license}`, /BY-SA/.test(s.license || '') ? h('em', { title: uiText('Se condividi un adattamento, conserva i crediti e rispetta la clausola Condividi allo stesso modo') }, uiText(' · condividi allo stesso modo')) : null),
          twin.length ? h('span', { class: 'hs-lib-twin' }, uiText`Stesso file di «${twin.map(t => t.title).join('», «')}»: puoi usarne uno solo e rimuovere l'altro.`) : null),
        h('div', { class: 'hs-lib-actions' },
          onPick ? h('button', { type: 'button', class: 'btn btn-primary btn-sm', title: mode === 'add' ? FUNCTION_HINT[fn] : null, onclick: () => { stopPreview(); closeLibrary(); onPick(s, mode === 'add' ? fn : undefined); } }, mode === 'add' ? uiText`${pickLabel} come ${fn === 'ambiente' ? uiText('ambiente') : uiText('effetto')}` : pickLabel) : null,
          menuButton(s))));
    }
    const hidden = cat === 'tuoi' ? S.userSamples.filter(s => s.hidden) : [];
    dyn.append(...[tabs,
      mode === 'add' ? h('div', { class: 'hs-lib-as', role: 'radiogroup', 'aria-label': uiText('Funzione del suono nella composizione') },
        h('span', { class: 'hs-lib-as-label' }, uiText('Aggiungi come')),
        ...[['consigliato', uiText('Come consigliato')], ['effetto', uiText('Effetto')], ['ambiente', uiText('Ambiente')]].map(([v, l]) => h('label', { class: 'hs-lib-as-opt' + (as === v ? ' on' : '') },
          h('input', { type: 'radio', name: 'hs-lib-as', value: v, checked: as === v, onchange: () => { as = v; render(); } }), h('span', {}, l))),
        h('p', { class: 'hs-hint' }, uiText`${FUNCTION_HINT.effetto} ${FUNCTION_HINT.ambiente} La categoria consigliata è solo un suggerimento.`)) : null,
      mode === 'pick' && cueLabel ? h('p', { class: 'hs-hint hs-lib-for' }, uiText`Per «${cueLabel}» (${category === 'ambiente' ? uiText('ambiente') : uiText('effetto')}): la funzione è quella dell'indicazione; puoi scegliere anche un suono consigliato per l'altra funzione.`) : null,
      list,
      hidden.length ? h('details', { class: 'hs-lib-hidden', open: showHidden || null, ontoggle: e => { showHidden = e.target.open; } },
        h('summary', {}, uiText`${hidden.length} ${hidden.length === 1 ? uiText('suono rimosso') : uiText('suoni rimossi')} dalla Biblioteca, conservati per i progetti che li usano`),
        h('ul', { class: 'hs-lib-list' }, ...hidden.map(s => h('li', { class: 'hs-lib-item hs-lib-own', 'data-sample': s.id },
          h('div', { class: 'hs-lib-info' }, h('strong', {}, s.title), h('span', {}, `${s.duration.toFixed(1)} s · ${s.fileName || ''}`)),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: async () => { await updateUserSample(s.id, { hidden: false }); render(); setStatus(uiText`«${s.title}» è di nuovo nella Biblioteca.`, 'ok'); } }, uiText('Rimetti nella Biblioteca')))))) : null].filter(Boolean));
  };

  /** Menu del materiale: informazioni; per i suoni propri anche rinomina, scarica, elimina. */
  function menuButton(s) {
    const own = s.origin === 'tuo';
    const wrap = h('div', { class: 'hs-lib-menu' });
    const items = [
      own ? ['rename', uiText('Rinomina'), () => { detail = s.id; render(); const t = $('#hsInfoTitle'); if (t) { t.focus(); t.select(); } }] : null,
      ['info', uiText('Informazioni e provenienza'), () => { detail = s.id; render(); }],
      own ? ['download', uiText('Scarica il file originale'), () => downloadOriginal(s.id).catch(e => setStatus(uiText('Download non riuscito: ') + e.message, 'error'))] : null,
      own ? ['delete', uiText('Elimina dalla Biblioteca…'), async () => { const r = await removeUserSample(s.id); if (r) { render(); setStatus(r === 'hidden' ? uiText`«${s.title}» tolto dalla Biblioteca: resta nei progetti che lo usano.` : uiText`«${s.title}» eliminato.`, 'ok'); } }] : null
    ].filter(Boolean);
    const menu = h('div', { class: 'hs-menu hs-lib-menu-list', role: 'menu', hidden: true },
      ...items.map(([k, label, run]) => h('button', { type: 'button', role: 'menuitem', 'data-action': k, class: k === 'delete' ? 'hs-danger' : '', onclick: () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); run(); } }, label)));
    const btn = h('button', { type: 'button', class: 'hs-mini hs-lib-more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: own ? uiText('Rinomina, informazioni, scarica, elimina') : uiText('Informazioni e provenienza'), 'aria-label': uiText`Altre azioni per ${s.title}`, html: sicon('more'),
      onclick: () => { const open = menu.hidden; for (const m of dlg.querySelectorAll('.hs-lib-menu-list')) m.hidden = true; menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) menu.querySelector('button').focus(); } });
    menu.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); } });
    wrap.append(btn, menu);
    return wrap;
  }

  /** Scheda di un materiale: dati del file, provenienza, licenza. Modificabile per i suoni propri. */
  function infoView(id) {
    const s = hooks.sampleById(id);
    const back = h('button', { type: 'button', class: 'hsw-linklike hs-lib-back', id: 'hsInfoBack', onclick: () => { detail = null; render(); } }, uiText('← Torna all\'elenco'));
    if (!s) return h('div', { class: 'hs-lib-detail' }, back, h('p', {}, uiText('Suono non trovato.')));
    const fact = (k, v) => (v ? h('div', { class: 'hs-fact' }, h('dt', {}, k), h('dd', {}, v)) : null);
    const facts = h('dl', { class: 'hs-facts' },
      fact(uiText('Durata'), `${s.duration.toFixed(1).replace('.', uiText(','))} s`),
      fact(uiText('Formato'), fmtFormat(s)),
      s.origin === 'tuo' ? fact(uiText('File originale'), s.fileName || uiText('nome non registrato (importato con una versione precedente)')) : fact('File', s.file),
      s.origin === 'tuo' ? fact(uiText('Dimensione'), fmtSize(s.size)) : null,
      s.origin === 'tuo' && s.sha256 ? fact(uiText('Impronta (SHA-256)'), s.sha256.slice(0, 16) + '…') : null,
      s.origin === 'tuo' && s.created ? fact(uiText('Importato il'), new Date(s.created).toLocaleDateString(uiText('it-IT'))) : null,
      h('div', { class: 'hs-fact', id: 'hsInfoUses' }, h('dt', {}, uiText('Usato in')), h('dd', {}, '…')));
    usageOf(s.id).then(u => { const dd = dlg.querySelector('#hsInfoUses dd'); if (dd) dd.textContent = !u.reliable ? uiText('non verificabile') : u.projects ? uiText`${u.projects === 1 ? uiText('1 progetto') : u.projects + uiText(' progetti')} di questo browser${u.names.length ? ': ' + u.names.join(', ') : ''}` : uiText('nessun progetto di questo browser'); });
    if (s.origin !== 'tuo') {
      // Materiale fornito con Hi-Storia (o arrivato con un progetto): informazioni come nel catalogo, non modificabili.
      return h('div', { class: 'hs-lib-detail', id: 'hsInfo', 'data-sample': s.id }, back,
        h('h4', {}, s.title), h('p', { class: 'hs-hint' }, NATURE[natureOf(s)] + (s.context ? ' · ' + s.context : '')), facts,
        h('dl', { class: 'hs-facts' },
          fact(uiText('Categoria consigliata'), catLabel(s.category).replace(/^consigliato come /, '')),
          fact(uiText('Ripetibile in ciclo'), s.loopable ? uiText('sì') : 'no'),
          fact(uiText('Autore'), s.author), fact(uiText('Licenza'), s.license), fact(uiText('Testo della licenza'), s.licenseUrl), fact(uiText('Originale'), s.source), fact(uiText('Modifiche'), s.modifications),
          fact(uiText('Luogo e data'), [s.place, s.year].filter(Boolean).join(', ')), fact(uiText('Licenza verificata il'), s.licenseChecked)));
    }
    const field = (label, input, hint) => h('label', { class: 'hs-field' }, h('span', {}, label), input, hint ? h('small', { class: 'hs-hint' }, hint) : null);
    const inp = (id, value, attrs = {}) => h('input', { type: 'text', id, value: value || '', maxlength: '300', ...attrs });
    const sel = (id, list, value) => h('select', { id }, ...list.map(([v, l]) => h('option', { value: v, selected: v === (value || '') }, l)));
    const f = {
      title: inp('hsInfoTitle', s.title, { maxlength: '120', required: true }),
      category: sel('hsInfoCategory', [['', uiText('Non indicata')], ['effetto', uiText('Effetto')], ['ambiente', uiText('Ambiente')]], s.category),
      loopable: h('input', { type: 'checkbox', id: 'hsInfoLoop', checked: !!s.loopable }),
      author: inp('hsInfoAuthor', s.author),
      provenance: sel('hsInfoProvenance', PROVENANCE, s.provenance),
      sourceName: inp('hsInfoSourceName', s.sourceName),
      source: inp('hsInfoSourceUrl', s.source, { type: 'url', placeholder: 'https://…', inputmode: 'url' }),
      license: sel('hsInfoLicense', LICENSES, s.license),
      licenseVersion: inp('hsInfoLicenseVersion', s.licenseVersion, { maxlength: '20', placeholder: uiText('es. 4.0') }),
      licenseOther: inp('hsInfoLicenseOther', s.licenseOther, { placeholder: uiText('quale licenza o autorizzazione') }),
      licenseUrl: inp('hsInfoLicenseUrl', s.licenseUrl, { type: 'url', placeholder: 'https://…', inputmode: 'url' }),
      attribution: h('textarea', { id: 'hsInfoAttribution', rows: '2', maxlength: '600' }, s.attribution || ''),
      notes: h('textarea', { id: 'hsInfoNotes', rows: '2', maxlength: '1000' }, s.notes || '')
    };
    const form = h('form', { class: 'hs-lib-detail hs-info-form', id: 'hsInfo', 'data-sample': s.id, onsubmit: async e => {
      e.preventDefault();
      const title = f.title.value.trim();
      if (!title) { f.title.focus(); return; }
      const patch = { title, category: f.category.value, loopable: f.loopable.checked };
      for (const k of ['author', 'provenance', 'sourceName', 'source', 'license', 'licenseVersion', 'licenseOther', 'licenseUrl', 'attribution', 'notes']) patch[k] = f[k].value.trim();
      try {
        await updateUserSample(s.id, patch);
        setStatus(uiText`Informazioni di «${title}» salvate. Il file originale e i suoi utilizzi non cambiano.`, 'ok');
        if (hooks.onSamplesChanged) hooks.onSamplesChanged();
        detail = null; render();
      } catch (err) { setStatus(uiText('Informazioni NON salvate: ') + err.message, 'error'); }
    } },
    back,
    h('div', { class: 'hs-info-cols' },
      h('fieldset', {}, h('legend', {}, uiText('Il materiale')),
        field(uiText('Titolo'), f.title, uiText('Il nome con cui compare nella Biblioteca e nei crediti. Il file originale non cambia.')),
        h('div', { class: 'hs-grid2' }, field(uiText('Categoria consigliata'), f.category), h('label', { class: 'hs-check hs-info-loop' }, f.loopable, h('span', {}, uiText('Ripetibile in ciclo senza stacchi')))),
        h('p', { class: 'hs-hint' }, uiText('La categoria è un suggerimento: nel montaggio puoi usare il suono come effetto o come ambiente. «Ripetibile» è una caratteristica tecnica del file, non una scelta narrativa.')),
        facts),
      h('fieldset', {}, h('legend', {}, uiText('Provenienza e licenza')),
        h('p', { class: 'hs-hint' }, uiText('Facoltativo: documenta da dove viene il suono. Le informazioni sono dichiarate da te: il programma non le verifica.')),
        field(uiText('Autore o autori'), f.author),
        h('div', { class: 'hs-grid2' }, field(uiText('Provenienza'), f.provenance), field(uiText('Fonte'), f.sourceName, uiText('es. nome dell\'archivio o della persona'))),
        field(uiText('Indirizzo della fonte (URL)'), f.source),
        h('div', { class: 'hs-grid2' }, field(uiText('Licenza'), f.license, uiText('«Registrato da noi» non vuol dire licenza aperta.')), field(uiText('Versione'), f.licenseVersion)),
        field(uiText('Altra licenza o autorizzazione'), f.licenseOther),
        field(uiText('Indirizzo della licenza (URL)'), f.licenseUrl),
        field(uiText('Attribuzione richiesta'), f.attribution, uiText('Il testo da citare nei crediti, se la licenza lo chiede.')),
        field(uiText('Note'), f.notes))),
    h('div', { class: 'hs-row hs-info-actions' },
      h('button', { type: 'submit', class: 'btn btn-primary btn-sm', id: 'hsInfoSave' }, uiText('Salva le informazioni')),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'hsInfoDownload', html: sicon('download') + uiText('<span>Scarica il file originale</span>'), onclick: () => downloadOriginal(s.id).catch(e => setStatus(uiText('Download non riuscito: ') + e.message, 'error')) }),
      h('button', { type: 'button', class: 'hsw-linklike', onclick: () => { detail = null; render(); } }, uiText('Annulla'))));
    const syncOther = () => { f.licenseOther.closest('label').hidden = f.license.value !== 'altra'; };
    f.license.addEventListener('change', syncOther); syncOther();
    return form;
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0]; fileInput.value = '';
    if (!file) return; // importazione annullata: nulla viene creato
    setStatus(uiText('Importazione…'));
    try {
      const r = await importUserSample(file, cat === 'ambiente' || cat === 'effetto' ? cat : '');
      if (!r) { setStatus(uiText('Importazione annullata: nulla è stato aggiunto.')); return; }
      const s = hooks.sampleById(r.id);
      cat = 'tuoi'; detail = null; q = ''; search.value = ''; render();
      const row = dlg.querySelector(`.hs-lib-item[data-sample="${CSS.escape(r.id)}"]`);
      if (row) { row.classList.add('hs-lib-new'); row.scrollIntoView({ block: 'nearest' }); }
      setStatus(r.reused ? uiText`Questo suono era già nella tua Biblioteca: «${s.title}». Nessuna copia creata.`
        : uiText`«${file.name}» aggiunto ai tuoi suoni${r.homonym ? uiText` come «${s.title}» (un altro suono ha lo stesso nome ma un contenuto diverso)` : ''}. Puoi completarne le informazioni dal menu ⋯${mode === 'add' ? uiText(' e aggiungerlo alla composizione') : ''}.`, 'ok');
    } catch (e) { setStatus(uiText`Impossibile importare «${file.name}»: ${e.message}. Nulla è stato aggiunto.`, 'error'); }
  });
  dlg.append(h('div', { class: 'modal-backdrop', onclick: closeLibrary }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsLibraryTitle' }, mode === 'add' ? uiText('Aggiungi un suono') : uiText('Biblioteca sonora')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeLibrary }, '✕')),
      h('div', { class: 'modal-body' }, main, status),
      h('div', { class: 'modal-footer' },
        h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsLibImport', title: uiText('Aggiunge il file alla Biblioteca (non alla composizione)'), onclick: () => fileInput.click(), html: icon('open') + uiText('<span>Importa un tuo suono</span>') }),
        S.project && hooks.openCredits ? h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsLibCredits', onclick: () => { closeLibrary(); hooks.openCredits(); } }, uiText('Crediti sonori')) : null,
        h('p', { class: 'hs-hint' }, uiText('I suoni importati restano in questo browser e vengono inclusi nei progetti salvati che li usano.')))));
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); if (detail) { detail = null; render(); } else closeLibrary(); } });
  dlg.addEventListener('pointerdown', e => { if (!e.target.closest('.hs-lib-menu')) for (const m of dlg.querySelectorAll('.hs-lib-menu-list')) m.hidden = true; });
  dlg.append(fileInput);
  document.getElementById('app').append(dlg);
  render();
  // Impronte dei suoni importati prima: per segnalare i doppioni già presenti (senza unirli).
  if (S.userSamples.some(s => !s.sha256)) userFingerprints().then(loadUserSamples).then(() => { if ($('#hsLibrary') === dlg && !detail) render(); }).catch(() => {});
  // Fuoco subito nella finestra: un Esc premuto appena aperta la chiude (non arriva al montaggio).
  (info ? ($('#hsInfoTitle') || $('#hsInfoBack')) : search).focus();
}

export function closeLibrary() {
  stopPreview();
  const d = $('#hsLibrary');
  if (d) leaveDialog(d);
}

export { fetchBytes, esc };
