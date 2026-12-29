// Blocchi per i test: su un computer lento il progetto, le registrazioni o i suoni della Biblioteca arrivano
// dopo il testo, e intanto la persona agisce. Il ritardo lo mette il test, senza attese a tempo: uno script
// iniziale trattiene ciò che deve arrivare e il test lo lascia andare quando vuole.
import { expect } from '@playwright/test';

/**
 * Predispone i blocchi: 'project' (consegna del progetto letto), 'focus' (cursore portato nel foglio dal core),
 * 'audio' (una registrazione scritta in questo browser, ma chi l'ha salvata non lo sa ancora: un archivio che si
 * sta aprendo, una take appena salvata), 'decode' (lettura di un file audio: una voce lunga), 'save' (salvataggio
 * del progetto, ancora in coda), 'write' (progetto scritto, ma chi l'ha salvato non lo sa ancora), 'catalog' (elenco
 * della Biblioteca: finché non arriva, Studio non è pronto), 'samples' (i suoi suoni: un file che si prepara), 'sound'
 * (un suono importato trovato in questo browser, ma chi l'ha cercato non lo sa ancora), 'render' (l'audio della composizione,
 * per misurarla), 'choice' (il ridisegno del Montaggio dopo una scelta in un elenco) e 'image' (una foto grande che si riduce).
 */
export async function gates(page) {
  await page.addInitScript(() => {
    const on = what => sessionStorage.getItem('hs-test-' + what) === '1';
    const gate = window.__gate = Object.fromEntries(['project', 'focus', 'audio', 'decode', 'save', 'write', 'catalog', 'samples', 'sound', 'render', 'choice', 'image'].map(w => [w, { on: on(w), queue: [] }]));
    const { get } = IDBObjectStore.prototype, { transaction } = IDBDatabase.prototype;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'projects' && this.transaction.mode === 'readonly') this.transaction.hsReadsProject = true;
      if (/^smp-/.test(key)) this.transaction.hsReadsSound = true;
      return get.call(this, key);
    };
    IDBDatabase.prototype.transaction = function (...args) {
      const t = transaction.apply(this, args);
      Object.defineProperty(t, 'oncomplete', {
        set(done) {
          t.addEventListener('complete', e => {
            const g = t.hsReadsProject ? gate.project : t.hsReadsSound ? gate.sound : args[1] !== 'readwrite' ? null : args[0] === 'audio' ? gate.audio : gate.write;
            if (g && g.on) g.queue.push(() => done.call(t, e)); else done.call(t, e);
          });
        }
      });
      return t;
    };
    const later = window.setTimeout, load = window.fetch, bitmap = window.createImageBitmap;
    const { decodeAudioData } = BaseAudioContext.prototype, { startRendering } = OfflineAudioContext.prototype;
    // Prima di salvare, saveProject aspetta questo ritardo, previsto per i test: qui è un nome, che si riconosce fra i timer.
    Object.defineProperty(window, '__hsSaveDelay', { get: () => gate.save.on && 'save' });
    window.setTimeout = (fn, ...rest) => {
      const g = gate.focus.on && /\beditor\.focus\(\)/.test(fn) ? gate.focus : gate.save.on && rest[0] === 'save' ? gate.save : gate.choice.on && /\bchoosing = false\b/.test(fn) ? gate.choice : null;
      return g ? g.queue.push(fn) : later(fn, ...rest);
    };
    window.fetch = async (url, ...rest) => {
      const g = /catalog\.json/.test(url) ? gate.catalog : /\/samples\//.test(url) ? gate.samples : null;
      if (g && g.on) await new Promise(go => g.queue.push(go));
      return load(url, ...rest);
    };
    BaseAudioContext.prototype.decodeAudioData = async function (...args) {
      if (gate.decode.on) await new Promise(go => gate.decode.queue.push(go));
      return decodeAudioData.apply(this, args);
    };
    OfflineAudioContext.prototype.startRendering = async function () {
      if (gate.render.on) await new Promise(go => gate.render.queue.push(go));
      return startRendering.call(this);
    };
    window.createImageBitmap = async (...args) => {
      if (gate.image.on) await new Promise(go => gate.image.queue.push(go));
      return bitmap(...args);
    };
  });
}
/** Da adesso, e nelle pagine successive, trattiene. */
export const hold = (page, ...what) => page.evaluate(all => { for (const w of all) { sessionStorage.setItem('hs-test-' + w, '1'); window.__gate[w].on = true; } }, what);
/** Lascia andare ciò che era trattenuto, nell'ordine; da qui in poi non trattiene più. */
export const release = (page, what) => page.evaluate(w => { sessionStorage.removeItem('hs-test-' + w); const g = window.__gate[w]; g.on = false; for (const go of g.queue.splice(0)) go(); }, what);
/** Quante cose sta trattenendo. */
export const held = (page, what) => page.evaluate(w => window.__gate[w].queue.length, what);
/** Un file grande: sceglierlo (choose) ne comincia la lettura, che si ferma. Restituisce la funzione che la fa finire. */
export async function reading(page, choose) {
  await page.evaluate(() => {
    const { arrayBuffer } = Blob.prototype;
    delete window.__read;
    Blob.prototype.arrayBuffer = async function () { Blob.prototype.arrayBuffer = arrayBuffer; await new Promise(go => { window.__read = go; }); return arrayBuffer.call(this); };
  });
  await choose();
  await expect.poll(() => page.evaluate(() => typeof window.__read)).toBe('function');
  return () => page.evaluate(() => window.__read());
}
