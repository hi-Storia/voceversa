import { uiText } from './i18n.js';
// Hi-Storia Studio — persistenza locale (IndexedDB).
//
// Due archivi separati dai documenti del Writer (che restano in localStorage):
//   projects  { docId, ...progetto }   metadati della partitura e delle take
//   audio     { id, blob, mime, duration, name, kind, created, docId }
//             (anche immagini e note a voce del diario: kind «diario-…»)
//             docId è il documento con cui il file è arrivato; i suoni della
//             Biblioteca non ne hanno uno. Un suono («smp-…») può servire
//             anche ad altri documenti: vedi dropSounds.
// Ogni scrittura si considera riuscita solo a transazione completata: in caso
// di errore (spazio esaurito, archivio bloccato) l'eccezione arriva al
// chiamante, che non mostra conferme.

const DB_NAME = 'hi-storia-studio';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error(uiText('IndexedDB non disponibile in questo browser'))); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'docId' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' }).createIndex('docId', 'docId');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; }; // chiuso dal browser: la prossima richiesta lo riapre
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error || new Error(uiText('apertura di IndexedDB non riuscita'))); };
    req.onblocked = () => reject(new Error(uiText('archivio locale bloccato da un\'altra scheda')));
  });
  return dbPromise;
}

/** Dalla prossima richiesta si usa un collegamento nuovo; ciò che è in corso su quello di adesso finisce. */
function reconnect() {
  const old = dbPromise;
  dbPromise = null;
  if (old) old.then(db => db.close()).catch(() => {});
}

/** Quando lo spazio finisce il browser dà solo un nome, «QuotaExceededError»: chi legge l'avviso deve sapere che cosa è successo. */
const inWords = error => (error && error.name === 'QuotaExceededError' ? new Error(uiText('nel browser non c\'è più spazio')) : error);
function tx(store, mode, fn, extra = []) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(extra.length ? [store, ...extra] : store, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(inWords(t.error) || new Error(uiText('scrittura non riuscita')));
    t.onabort = () => reject(inWords(t.error) || new Error(uiText('scrittura annullata (spazio esaurito?)')));
    try {
      const r = fn(t.objectStore(store));
      if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    } catch (e) {
      t.abort();
      reject(e);
    }
  }));
}

// Documenti eliminati. Un salvataggio può arrivare quando il suo documento non c'è più: era in coda, la voce si
// stava ancora leggendo, si stava registrando. Scriverlo rimetterebbe nel browser un progetto o una voce che
// nessuno vede: da qui in poi si rifiuta. Quelli chiesti prima passano, e deleteProject li cancella: IndexedDB
// esegue le scritture nell'ordine in cui sono state chieste.
const deleted = new Set();
export const isDeleted = docId => deleted.has(docId);
export const markDeleted = docId => { deleted.add(docId); };
/** Il documento si apre, quindi c'è: un backup può riportarne uno eliminato con lo stesso identificativo. */
export const reopened = docId => { deleted.delete(docId); };
const unlessDeleted = (docId, write) => (isDeleted(docId) ? Promise.reject(new Error(uiText('il documento è stato eliminato'))) : write());

/**
 * Il progetto di un documento, o niente se non ne ha uno. Una lettura non riuscita si ripete due volte, con un
 * collegamento nuovo: quello di prima può essere stato chiuso dal browser. Se non riesce ancora l'errore arriva a chi
 * l'ha chiesta, che non deve scambiarlo per «nessun progetto»: ne salverebbe uno vuoto al posto di quello vero.
 */
export async function getProject(docId) {
  for (const wait of [250, 1000, 0]) {
    try { return await tx('projects', 'readonly', s => s.get(docId)); } catch (e) {
      if (!wait) throw e;
      reconnect();
      await new Promise(go => setTimeout(go, wait));
    }
  }
}
// Anche durante Annulla la traccia e i suoi allegati devono tornare insieme, e un archivio aperto porta i suoi suoni con
// il progetto che li cita. Un file che c'è già non si riscrive: un suono può essere della Biblioteca o di un altro documento.
// needs: file che dovrebbero già esserci. Se ne manca uno non si scrive niente, e l'errore dice quale (missing).
export const putProject = (project, files = [], needs = []) => unlessDeleted(project.docId, () => {
  let missing = null;
  return tx('projects', 'readwrite', s => {
    const audio = () => s.transaction.objectStore('audio');
    for (const file of files) audio().getKey(file.id).onsuccess = e => { if (!e.target.result) audio().put(file); };
    for (const id of needs) audio().getKey(id).onsuccess = e => { if (!e.target.result) { missing = id; s.transaction.abort(); } };
    return s.put({ ...project, modified: Date.now() });
  }, files.length || needs.length ? ['audio'] : [])
    .catch(e => { throw missing ? Object.assign(new Error(uiText('un file non è più in questo browser')), { missing }) : e; });
});
export const listProjects = () => tx('projects', 'readonly', s => s.getAll());
export const getAudio = id => tx('audio', 'readonly', s => s.get(id));
export const putAudio = rec => unlessDeleted(rec.docId, () => tx('audio', 'readwrite', s => s.put(rec)));
export const listAudio = () => tx('audio', 'readonly', s => s.getAll());
export const deleteAudio = id => tx('audio', 'readwrite', s => s.delete(id));

/**
 * Immagini e note a voce del diario che nessuna traccia cita più (traccia eliminata, poi pagina
 * chiusa prima di lasciare il documento): chi le ha eliminate non deve ritrovarsele nel browser.
 * Solo i file del diario di questo documento; quelli appena scritti si lasciano, un'altra scheda
 * potrebbe non aver ancora salvato la traccia che li cita. inUse: quelli di una bozza non ancora salvata.
 */
export function pruneDiary(docId, inUse = []) {
  // Se un'altra scheda può ancora annullare, si rimanda alla prossima apertura.
  // Rileggere nella stessa transazione evita di cancellare un allegato appena ripristinato.
  const prune = () => tx('projects', 'readwrite', projects => {
    const audio = projects.transaction.objectStore('audio');
    projects.get(docId).onsuccess = ({ target: { result: p } }) => {
      if (!p) return;
      const keep = new Set([...inUse, ...(p.diary || []).flatMap(e => [e.image?.id, e.audio?.id])]);
      audio.index('docId').openCursor(docId).onsuccess = e => {
        const c = e.target.result;
        if (!c) return;
        if (/^diario-/.test(c.value.kind || '') && !keep.has(c.value.id) && c.value.created < Date.now() - 60000) c.delete();
        c.continue();
      };
    };
  }, ['audio']);
  return navigator.locks ? navigator.locks.request(docLock(docId), { ifAvailable: true }, lock => lock && prune()) : prune();
}

const isSound = id => id.startsWith('smp-');
export async function deleteProject(docId) {
  markDeleted(docId); // subito, prima di ogni attesa
  const audio = await tx('audio', 'readonly', s => s.index('docId').getAllKeys(docId));
  await open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'audio'], 'readwrite');
    t.objectStore('projects').delete(docId);
    for (const k of audio || []) if (!isSound(k)) t.objectStore('audio').delete(k);
    t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  }));
  await dropSounds();
}

/**
 * I suoni arrivati con un documento che non c'è più restano finché un progetto li cita, in qualunque punto: chi apre un
 * archivio riusa il suono che c'è già, quindi lo stesso file può servire a più documenti. Se un progetto non si legge
 * non si sa che cosa cita: la transazione si annulla da sé, e restano tutti. Si guardano tutti, non solo quelli del
 * documento appena eliminato: ciò che è rimasto per un altro documento, o nel dubbio, se ne va quando non serve più.
 */
const dropSounds = () => tx('projects', 'readwrite', projects => {
  const audio = projects.transaction.objectStore('audio'), left = [];
  let docs;
  projects.getAllKeys().onsuccess = e => { docs = e.target.result; };
  audio.index('docId').openKeyCursor().onsuccess = ({ target: { result: c } }) => {
    if (c) {
      if (isSound(c.primaryKey) && !docs.includes(c.key)) left.push(c.primaryKey);
      c.continue();
    } else if (left.length) projects.getAll().onsuccess = e => {
      const text = JSON.stringify(e.target.result);
      const cited = id => text.includes(JSON.stringify(id)) || text.includes(JSON.stringify('sample:' + id));
      for (const id of left) if (!cited(id.slice(4))) audio.delete(id);
    };
  };
}, ['audio']);

// ------------------------------------------------------------------ eliminazioni in sospeso
// L'audio eliminato dalla persona resta finché si può annullare, cioè finché il suo documento è
// aperto (elenco in project.pendingAudioDelete). Lo stesso documento può essere aperto in un'altra
// scheda, che può ancora annullare: ogni scheda tiene un blocco condiviso (Web Locks) sul documento
// che ha aperto, e chi cancella ne chiede uno esclusivo, cioè aspetta che nessuna lo tenga più.
const docLock = docId => 'hs-doc:' + docId;
let leave = () => {};
export function holdDoc(docId) {
  leave();
  const left = new Promise(resolve => { leave = resolve; });
  if (navigator.locks) navigator.locks.request(docLock(docId), { mode: 'shared' }, () => left).catch(() => {});
}
export const leaveDoc = () => leave();
export const whenClosed = (docId, fn) => (navigator.locks ? navigator.locks.request(docLock(docId), fn) : fn());

/**
 * Cancella i file indicati e li toglie dall'elenco del progetto salvato, in un solo passo. Restano
 * quelli che il progetto salvato cita ancora in qualunque punto (delle modifiche di montaggio non si
 * tiene conto: ricordano solo su quale registrazione è stata disegnata una curva) e quelli che non
 * appartengono al documento, come i suoni della Biblioteca.
 */
export const purgeAudio = (docId, ids) => open().then(db => new Promise((resolve, reject) => {
  const t = db.transaction(['projects', 'audio'], 'readwrite');
  const projects = t.objectStore('projects'), audio = t.objectStore('audio');
  projects.get(docId).onsuccess = ({ target: { result: p } }) => {
    const text = p ? JSON.stringify({ ...p, edits: {}, pendingAudioDelete: [] }) : '';
    const cited = id => text.includes(`"${id}"`) || text.includes(`"audio:${id}"`);
    audio.index('docId').getAllKeys(docId).onsuccess = e => { for (const id of e.target.result) if (ids.includes(id) && !cited(id)) audio.delete(id); };
    if (p && p.pendingAudioDelete) projects.put({ ...p, pendingAudioDelete: p.pendingAudioDelete.filter(id => !ids.includes(id)) });
  };
  t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
}));

export async function clearAll() {
  await open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'audio'], 'readwrite'), projects = t.objectStore('projects');
    // Anche i documenti già lasciati: una loro voce può essere ancora in lettura.
    projects.getAllKeys().onsuccess = e => e.target.result.forEach(markDeleted);
    projects.clear(); t.objectStore('audio').clear();
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  }));
}

export async function usage() {
  const audio = await listAudio();
  const sounds = audio.filter(a => !a.kind?.startsWith('diario-'));
  const bytes = sounds.reduce((s, a) => s + (a.blob ? a.blob.size : 0), 0);
  return { recordings: sounds.length, diary: audio.length - sounds.length, bytes };
}

/** Chiede al browser di non sfrattare i dati (nessuna richiesta all'utente in Chrome). */
export async function requestPersistence() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch (e) { return false; }
}
