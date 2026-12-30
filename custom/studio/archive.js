import { uiText } from './i18n.js';
// Hi-Storia Studio — progetto portabile (.vove) e raccolta di progetti (.vove).
//
// Dal 18/12/2026 i file si chiamano .vove; dentro restano archivi ZIP. Gli
// archivi .hsproject.zip precedenti si aprono come prima: il contenuto del
// progetto singolo non è cambiato (stesso ARCHIVE_FORMAT), solo il nome del file.
// Una stessa estensione per i due tipi: all'apertura decide il manifest.
//
// Progetto singolo, struttura dell'archivio (versione 1):
//   manifest.json          formato, versione, documento, progetto, elenco risorse
//   document.html          il testo del documento (HTML del Writer, con i marcatori dei brani)
//   audio/<id>.<ext>       registrazioni e file importati usati dalle take
//   samples/<id>.wav       campioni della biblioteca usati dalle indicazioni
//   diario/<id>.<ext>      immagini e note a voce del diario (manifest.diary)
//   LICENZE.txt            provenienza e licenze dei campioni inclusi
// L'archivio è autosufficiente: si riapre anche senza il catalogo online.
// Dal formato 2 il manifest contiene l'impronta SHA-256 di ogni file, che
// viene verificata all'apertura (archivi troncati o modificati).

import { FORMAT_VERSION, upgradeProject, uid } from './model.js';

export const ARCHIVE_FORMAT = 'hi-storia-studio-project';
export const EXTENSION = '.vove';

// Raccolta (versione 1): più progetti interi, ognuno com'è in un .vove singolo.
//   manifest.json            format, formatVersion, titolo, elenco dei progetti (file, titolo, impronta)
//   progetti/NN-titolo.vove  un progetto singolo per documento, invariato
//   LEGGIMI.txt              che cos'è e come si apre
// I progetti non vengono scompattati né fusi: si possono estrarre a mano e
// riaprire uno per uno, anche con una versione che non conosce le raccolte.
export const COLLECTION_FORMAT = 'voceversa-raccolta';
export const COLLECTION_VERSION = 1;

function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../../vendor/jszip.min.js', import.meta.url).href;
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => reject(new Error(uiText('libreria ZIP non disponibile')));
    document.head.append(s);
  });
}

const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/aac': 'aac',
  'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
async function sha256(data) {
  const buf = data instanceof Blob ? await data.arrayBuffer() : (typeof data === 'string' ? new TextEncoder().encode(data) : data);
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export const extOf = mime => EXT[(mime || '').split(';')[0]] || 'bin';

/**
 * @param doc       { id, title, content }
 * @param project   progetto Studio
 * @param getAudio  id → record audio { blob, mime, duration, name, kind }
 * @param catalog   catalogo dei campioni; fetchSample(sample) → Blob
 */
export async function exportProject({ doc, project, getAudio, catalog, fetchSample, appVersion }) {
  const JSZip = await loadJSZip();
  const zip = new JSZip();
  const audio = [];
  for (const take of project.takes) {
    const rec = await getAudio(take.audio);
    if (!rec || !rec.blob) throw new Error(uiText`registrazione mancante (${take.audio}): il progetto non può essere esportato completo`);
    if (audio.some(a => a.id === rec.id)) continue;
    const file = `audio/${rec.id}.${extOf(rec.mime)}`;
    zip.file(file, rec.blob);
    audio.push({ id: rec.id, file, mime: rec.mime, duration: rec.duration, name: rec.name || '', kind: rec.kind || 'take', created: rec.created, sha256: await sha256(rec.blob) });
  }
  const used = [...new Set([...project.cues.map(c => c.sample), ...(project.freeClips || []).map(f => (f.source || '').replace(/^sample:/, ''))].filter(Boolean))];
  const samples = [];
  for (const id of used) {
    const s = catalog.samples.find(x => x.id === id);
    if (!s) continue;
    // I suoni importati non hanno un file di catalogo: si salvano con il loro id (un file per materiale).
    const file = s.file ? `samples/${s.file}` : `samples/${s.id}.${extOf(s.mime)}`;
    const blob = await fetchSample(s);
    zip.file(file, blob);
    samples.push({ ...s, file, sha256: await sha256(blob) });
  }
  // Non esportare una copia incompleta o allegati appartenenti a un altro documento.
  const diary = [];
  for (const m of (project.diary || []).flatMap(e => [e.image, e.audio]).filter(Boolean)) {
    if (diary.some(x => x.id === m.id)) continue;
    const rec = await getAudio(m.id);
    if (!rec?.blob || rec.docId !== doc.id || !rec.kind?.startsWith('diario-')) {
      throw new Error(uiText('Manca un allegato del diario. Riapri il file originale oppure esporta senza il diario.'));
    }
    const file = `diario/${rec.id}.${extOf(rec.mime)}`;
    zip.file(file, rec.blob);
    diary.push({ id: rec.id, file, mime: rec.mime, duration: rec.duration, kind: rec.kind, created: rec.created, sha256: await sha256(rec.blob) });
  }
  const manifest = {
    format: ARCHIVE_FORMAT, formatVersion: FORMAT_VERSION, app: 'VoceVersa', appVersion, exported: new Date().toISOString(),
    document: { id: doc.id, title: doc.title, file: 'document.html' },
    project: { ...project, docId: doc.id }, audio, samples, ...(diary.length ? { diary } : {})
  };
  manifest.document.sha256 = await sha256(doc.content || '');
  delete manifest.project.pendingAudioDelete; // riguarda solo l'archivio di questo browser
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('document.html', doc.content || '');
  // Per i suoni importati: le informazioni dichiarate da chi li ha importati (mai completate dal programma).
  const own = s => [uiText`- ${s.title} (${s.file}${s.fileName ? uiText(', file originale «') + s.fileName + '»' : ''}) — importato dagli autori del progetto`,
    uiText`  autore: ${s.author || uiText('non indicato')}`, s.sourceName || s.source ? uiText`  fonte: ${[s.sourceName, s.source].filter(Boolean).join(', ')}` : '',
    uiText`  licenza dichiarata: ${s.license ? [s.license === 'propria' ? uiText('materiale proprio') : s.license === 'altra' ? (s.licenseOther || 'altra') : s.license, s.licenseVersion].filter(Boolean).join(' ') : uiText('non specificata')}${s.licenseUrl ? ' ' + s.licenseUrl : ''}`,
    s.attribution ? uiText`  attribuzione: ${s.attribution}` : ''].filter(Boolean).join('\n');
  zip.file('LICENZE.txt', uiText('Campioni sonori inclusi in questo progetto\n\n') + (samples.map(s => s.origin === 'tuo' ? own(s) :
    uiText`- ${s.title} (${s.file}) — ${s.origin === 'sintetico' ? uiText('sintetico') : s.origin === 'registrazione' ? uiText('registrazione') : s.origin}, ${s.author}, licenza ${s.license} ${s.licenseUrl || ''}${s.source ? uiText('\n  originale: ') + s.source : ''}${s.modifications ? '\n  ' + s.modifications : ''}`).join('\n') || uiText('(nessuno)')) +
    uiText('\n\nVerifica i diritti e i crediti delle registrazioni in audio/ prima della condivisione.\n'));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
}

/**
 * Legge un archivio di progetto. Restituisce i dati da salvare con nuovi
 * identificativi (così non si sovrascrivono documenti o registrazioni già presenti).
 */
export async function readProject(blob) {
  const JSZip = await loadJSZip();
  let zip;
  try { zip = await JSZip.loadAsync(blob); } catch (e) { throw new Error(uiText('il file non è un archivio ZIP valido')); }
  const mf = zip.file('manifest.json');
  if (!mf) throw new Error(uiText('manca manifest.json: non è un progetto di VoceVersa'));
  const manifest = JSON.parse(await mf.async('string'));
  if (manifest.format !== ARCHIVE_FORMAT) throw new Error(uiText('formato di progetto sconosciuto'));
  if (manifest.formatVersion > FORMAT_VERSION) throw new Error(uiText('il progetto è stato creato con una versione più recente di VoceVersa'));
  const verify = async (name, data, expected) => {
    if (expected && (await sha256(data)) !== expected) throw new Error(uiText`il file ${name} è danneggiato o è stato modificato`);
  };
  const docFile = zip.file(manifest.document.file);
  if (!docFile) throw new Error(uiText('manca il testo del documento'));
  const html = await docFile.async('string');
  await verify(manifest.document.file, html, manifest.document.sha256);
  const project = upgradeProject(manifest.project);
  const idMap = new Map();
  const audio = [];
  for (const a of manifest.audio || []) {
    const f = zip.file(a.file);
    if (!f) throw new Error(uiText`manca il file ${a.file}`);
    const bytes = await f.async('arraybuffer');
    await verify(a.file, bytes, a.sha256);
    const id = uid('a');
    idMap.set(a.id, id);
    audio.push({ id, blob: new Blob([bytes], { type: a.mime }), mime: a.mime, duration: a.duration, name: a.name, kind: a.kind, created: a.created || Date.now() });
  }
  project.takes = project.takes.map(t => ({ ...t, audio: idMap.get(t.audio) || t.audio }));
  project.freeClips = (project.freeClips || []).map(f => ({ ...f, source: f.source && f.source.startsWith('audio:') ? 'audio:' + (idMap.get(f.source.slice(6)) || f.source.slice(6)) : f.source }));
  // Volume nel tempo: il materiale su cui è stata disegnata la curva segue i nuovi identificativi
  // (stesse registrazioni, quindi la curva non va segnalata da rivedere).
  for (const e of Object.values(project.edits || {})) {
    if (e && e.env && typeof e.env.src === 'string' && e.env.src.startsWith('audio:') && idMap.has(e.env.src.slice(6))) e.env = { ...e.env, src: 'audio:' + idMap.get(e.env.src.slice(6)) };
  }
  const missing = project.takes.filter(t => !audio.some(a => a.id === t.audio));
  if (missing.length) throw new Error(uiText`mancano ${missing.length} registrazioni nell'archivio`);
  // Diario: stessi controlli delle registrazioni e nuovi identificativi; gli allegati citano le take
  // con il loro id, che non cambia.
  const diary = [], diaryIds = new Map();
  for (const m of manifest.diary || []) {
    const f = zip.file(m.file);
    if (!f) throw new Error(uiText`manca il file ${m.file}`);
    const bytes = await f.async('arraybuffer');
    await verify(m.file, bytes, m.sha256);
    const id = uid('d');
    diaryIds.set(m.id, id);
    diary.push({ id, blob: new Blob([bytes], { type: m.mime }), mime: m.mime, duration: m.duration, name: '', kind: m.kind, created: m.created || Date.now() });
  }
  const moved = m => ({ ...m, id: diaryIds.get(m.id) || uid('d') });
  if (Array.isArray(project.diary)) project.diary = project.diary.map(e => ({
    ...e, ...(e.image ? { image: moved(e.image) } : {}), ...(e.audio ? { audio: moved(e.audio) } : {})
  }));
  const samples = [];
  // Archivi esportati prima del 06/12/2026: ogni suono importato finiva nello stesso file
  // (samples/undefined) e restava solo l'ultimo. Solo in quel caso — più voci del manifest
  // sullo stesso file — un'impronta diversa non è un danno dell'archivio ma un suono che non
  // c'è: si apre il resto e si dice esplicitamente che cosa manca. Ogni altra differenza
  // d'impronta resta un errore.
  const perFile = new Map();
  for (const s of manifest.samples || []) perFile.set(s.file, (perFile.get(s.file) || 0) + 1);
  const lastOn = new Map();
  for (const s of manifest.samples || []) lastOn.set(s.file, s); // nel file condiviso è rimasto l'ultimo scritto
  const missingSamples = [];
  // Del suono perduto si conserva ciò che il manifest dice davvero: impronta del file originale
  // (calcolata prima della sovrascrittura), titolo, categoria, durata. Non la licenza: le versioni
  // di allora la scrivevano da sé per i suoni importati.
  const lostInfo = s => ({ id: s.id, title: s.title || s.id, sha256: s.sha256 || '', duration: s.duration, category: s.category || '', fileName: s.fileName || '' });
  for (const s of manifest.samples || []) {
    const f = zip.file(s.file);
    if (!f) throw new Error(uiText`manca il file ${s.file}`);
    const bytes = await f.async('arraybuffer');
    if (perFile.get(s.file) > 1 && (s.sha256 ? (await sha256(bytes)) !== s.sha256 : lastOn.get(s.file) !== s)) {
      missingSamples.push(lostInfo(s));
      continue;
    }
    await verify(s.file, bytes, s.sha256);
    samples.push({ ...s, blob: new Blob([bytes], { type: s.mime || 'audio/wav' }) });
  }
  return { title: manifest.document.title, html, project, audio, diary, samples, missingSamples, manifest };
}

/**
 * Crea una raccolta da progetti già esportati.
 * @param items [{ title, blob }] nell'ordine voluto
 */
export async function exportCollection({ title, items, appVersion }) {
  const JSZip = await loadJSZip();
  const zip = new JSZip();
  const slug = t => (t || 'progetto').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'progetto';
  const projects = [];
  const width = String(items.length).length < 2 ? 2 : String(items.length).length;
  for (const [i, it] of items.entries()) {
    const file = `progetti/${String(i + 1).padStart(width, '0')}-${slug(it.title)}${EXTENSION}`;
    // I progetti sono già compressi (e l'audio non si comprime): si archiviano così come sono.
    zip.file(file, it.blob, { compression: 'STORE' });
    projects.push({ file, title: it.title, size: it.blob.size, sha256: await sha256(it.blob) });
  }
  const manifest = { format: COLLECTION_FORMAT, formatVersion: COLLECTION_VERSION, app: 'VoceVersa', appVersion, exported: new Date().toISOString(), title, projects };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('LEGGIMI.txt', uiText`${title}\n\nRaccolta di ${projects.length} progetti di VoceVersa, esportata il ${new Date().toLocaleDateString(uiText('it-IT'))}.\n` +
    uiText`Si apre con «Apri» in VoceVersa: si sceglie quali progetti aggiungere.\n` +
    uiText`Ogni file nella cartella progetti/ è un progetto completo (testo, partitura, registrazioni, suoni, montaggio)\n` +
    uiText`e si può anche estrarre e aprire da solo.\n\n` + projects.map(p => `- ${p.title} (${p.file})`).join('\n') + '\n');
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
}

/**
 * Che cosa contiene un file .vove (o .hsproject.zip): un progetto singolo o una raccolta.
 * Per una raccolta restituisce l'elenco e una funzione che legge (e verifica) ciascun progetto.
 */
export async function inspectArchive(blob) {
  const JSZip = await loadJSZip();
  let zip;
  try { zip = await JSZip.loadAsync(blob); } catch (e) { throw new Error(uiText('il file non è un archivio ZIP valido')); }
  const mf = zip.file('manifest.json');
  if (!mf) throw new Error(uiText('manca manifest.json: non è un progetto di VoceVersa'));
  let manifest;
  try { manifest = JSON.parse(await mf.async('string')); } catch (e) { throw new Error(uiText('manifest.json non è leggibile')); }
  if (manifest.format === ARCHIVE_FORMAT) return { kind: 'progetto' };
  if (manifest.format !== COLLECTION_FORMAT) throw new Error(uiText('formato di progetto sconosciuto'));
  if (manifest.formatVersion > COLLECTION_VERSION) throw new Error(uiText('la raccolta è stata creata con una versione più recente di VoceVersa'));
  const projects = (manifest.projects || []).map(p => ({ file: p.file, title: p.title || p.file, size: p.size, sha256: p.sha256 }));
  return {
    kind: 'raccolta', title: manifest.title || uiText('Raccolta'), exported: manifest.exported, projects,
    async read(p) {
      const f = zip.file(p.file);
      if (!f) throw new Error(uiText`manca il file ${p.file}`);
      const bytes = await f.async('arraybuffer');
      if (p.sha256 && (await sha256(bytes)) !== p.sha256) throw new Error(uiText`il file ${p.file} è danneggiato o è stato modificato`);
      return new Blob([bytes], { type: 'application/zip' });
    }
  };
}
