// Hi-Storia Studio — esportazione MP3 (sperimentale).
// Codificatore: @breezystack/lamejs (porting JavaScript di LAME, LGPL-3.0),
// servito come file separato e non modificato in vendor/lamejs.js e caricato
// solo quando serve. Nessun dato lascia il browser.

let lame = null;
async function load() {
  if (!lame) lame = await import(new URL('../../vendor/lamejs.js', import.meta.url).href);
  return lame;
}

const toInt16 = f => {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
  return out;
};

/** Codifica un AudioBuffer (mono o stereo) in MP3 CBR. */
export async function encodeMp3(buffer, kbps = 192, onProgress) {
  const { Mp3Encoder } = await load();
  const ch = Math.min(2, buffer.numberOfChannels);
  const enc = new Mp3Encoder(ch, buffer.sampleRate, kbps);
  const L = toInt16(buffer.getChannelData(0));
  const R = ch > 1 ? toInt16(buffer.getChannelData(1)) : null;
  const block = 1152 * 40, parts = [];
  for (let i = 0; i < L.length; i += block) {
    const out = ch > 1 ? enc.encodeBuffer(L.subarray(i, i + block), R.subarray(i, i + block)) : enc.encodeBuffer(L.subarray(i, i + block));
    if (out.length) parts.push(new Uint8Array(out));
    if (onProgress && (i / block) % 20 === 0) { onProgress(i / L.length); await new Promise(r => setTimeout(r, 0)); }
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  onProgress && onProgress(1);
  return new Blob(parts, { type: 'audio/mpeg' });
}
