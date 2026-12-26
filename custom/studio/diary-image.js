import { uiText } from './i18n.js';
// Hi-Storia Studio — immagini del diario: ridotte in questo browser prima di essere salvate.
//
// Adattato da Scholasticad (js/project-journal-image-optimizer.js, Schola Fabra): stesse
// misure e stessi tentativi. Cambia ciò che si salva: qui un file (Blob) accanto alle
// registrazioni, non un testo codificato dentro il progetto, che viene riscritto per intero
// a ogni modifica della partitura.

const LIMITS = {
  maxLongSide: 1600, maxPixels: 2.5e6, minLongSide: 320,
  qualities: [0.82, 0.72, 0.62, 0.52], scales: [1, 0.85, 0.7, 0.55, 0.4],
  maxBytes: 768 * 1024,             // file prodotto
  maxSourceBytes: 20 * 1024 * 1024, // file di partenza
  maxDecodedPixels: 50e6            // le fotografie dei telefoni arrivano a 48 megapixel
};

/** Dimensioni entro i limiti, senza mai ingrandire. */
export function fitImage(width, height, L = LIMITS) {
  const k = Math.min(1, L.maxLongSide / Math.max(width, height), Math.sqrt(L.maxPixels / (width * height)));
  return { width: Math.max(1, Math.floor(width * k)), height: Math.max(1, Math.floor(height * k)) };
}

async function decode(blob) {
  try {
    const b = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    return { src: b, width: b.width, height: b.height, close: () => b.close() };
  } catch (e) {
    // Alcuni formati (per esempio SVG) si leggono solo come elemento immagine.
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error(uiText('il file non contiene un’immagine leggibile'))); img.src = url; });
      return { src: img, width: img.naturalWidth || 1024, height: img.naturalHeight || 768, close() {} };
    } finally { URL.revokeObjectURL(url); }
  }
}
function draw(src, width, height) {
  const cv = document.createElement('canvas');
  cv.width = width; cv.height = height;
  cv.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, width, height);
  return cv;
}
function hasAlpha(cv) {
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}
const encode = (cv, mime, q) => new Promise(r => cv.toBlob(r, mime, q));

/**
 * Riduce un'immagine. Restituisce { blob, mime, width, height, size }.
 * WebP; dove il browser non lo scrive, JPEG (o PNG se ci sono trasparenze).
 */
export async function optimizeImage(file, L = LIMITS) {
  if (!file || (file.type && !/^image\//i.test(file.type))) throw new Error(uiText('scegli un file immagine'));
  if (file.size > L.maxSourceBytes) throw new Error(uiText('il file è troppo grande (massimo 20 MB)'));
  const img = await decode(file);
  try {
    if (img.width * img.height > L.maxDecodedPixels) throw new Error(uiText('l’immagine ha troppi pixel per essere elaborata qui'));
    const base = fitImage(img.width, img.height, L);
    const first = draw(img.src, base.width, base.height);
    let mime = 'image/webp';
    const probe = await encode(first, mime, L.qualities[0]);
    if (!probe || probe.type !== mime) mime = hasAlpha(first) ? 'image/png' : 'image/jpeg';
    const floor = Math.min(1, L.minLongSide / Math.max(base.width, base.height));
    for (const s of L.scales) {
      const k = Math.max(floor, s), w = Math.max(1, Math.floor(base.width * k)), hgt = Math.max(1, Math.floor(base.height * k));
      const cv = k === 1 ? first : draw(img.src, w, hgt);
      for (const q of mime === 'image/png' ? [undefined] : L.qualities) {
        const blob = await encode(cv, mime, q);
        if (!blob || blob.type !== mime) throw new Error(uiText('il browser non riesce a preparare l’immagine'));
        if (blob.size <= L.maxBytes) return { blob, mime, width: w, height: hgt, size: blob.size };
      }
      if (k === floor) break;
    }
    throw new Error(uiText('l’immagine resta troppo pesante anche ridotta'));
  } finally { img.close(); }
}
