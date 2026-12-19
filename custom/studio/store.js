import { uiText } from './i18n.js';
// Hi-Storia Studio — persistenza locale (IndexedDB).
//
// Due archivi separati dai documenti del Writer (che restano in localStorage):
//   projects  { docId, ...progetto }   metadati della partitura e delle take
//   audio     { id, blob, mime, duration, name, kind, created, docId }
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
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error || new Error(uiText('apertura di IndexedDB non riuscita'))); };
    req.onblocked = () => reject(new Error(uiText('archivio locale bloccato da un\'altra scheda')));
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error(uiText('scrittura non riuscita')));
    t.onabort = () => reject(t.error || new Error(uiText('scrittura annullata (spazio esaurito?)')));
    const r = fn(t.objectStore(store));
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
  }));
}

export const getProject = docId => tx('projects', 'readonly', s => s.get(docId));
export const putProject = project => tx('projects', 'readwrite', s => s.put({ ...project, modified: Date.now() }));
export const listProjects = () => tx('projects', 'readonly', s => s.getAll());
export const getAudio = id => tx('audio', 'readonly', s => s.get(id));
export const putAudio = rec => tx('audio', 'readwrite', s => s.put(rec));
export const listAudio = () => tx('audio', 'readonly', s => s.getAll());
export const deleteAudio = id => tx('audio', 'readwrite', s => s.delete(id));

export async function deleteProject(docId) {
  const audio = await tx('audio', 'readonly', s => s.index('docId').getAllKeys(docId));
  await open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'audio'], 'readwrite');
    t.objectStore('projects').delete(docId);
    for (const k of audio || []) t.objectStore('audio').delete(k);
    t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  }));
}

export async function clearAll() {
  await open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(['projects', 'audio'], 'readwrite');
    t.objectStore('projects').clear(); t.objectStore('audio').clear();
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  }));
}

export async function usage() {
  const audio = await listAudio();
  const bytes = audio.reduce((s, a) => s + (a.blob ? a.blob.size : 0), 0);
  return { recordings: audio.length, bytes };
}

/** Chiede al browser di non sfrattare i dati (nessuna richiesta all'utente in Chrome). */
export async function requestPersistence() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch (e) { return false; }
}
