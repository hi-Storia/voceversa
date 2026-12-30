// Fixture audio deterministiche per i test di Studio: toni puri a frequenze
// diverse (una per brano), WAV PCM 16 bit mono.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function toneWav(freq, seconds, rate = 22050, amp = 0.5) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  const fade = Math.round(0.01 * rate);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / rate) * amp * env * 32767), 44 + i * 2);
  }
  return b;
}

export function toneFile(name, freq, seconds) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-voice-'));
  const p = path.join(dir, name);
  fs.writeFileSync(p, toneWav(freq, seconds));
  return p;
}

/**
 * Una lettura finta: ogni frase è una nota diversa, così si sente quale c'è, e dove. parts: [Hz, secondi] per una frase, un numero per
 * una pausa di tanti secondi. gain: quanto forte, in ognuno dei canali.
 */
export function reading(parts, { rate = 22050, gain = [0.4] } = {}) {
  const secs = parts.map(p => (Array.isArray(p) ? p[1] : p)), n = Math.round(secs.reduce((s, t) => s + t, 0) * rate), fade = 0.01 * rate, x = new Float32Array(n);
  let at = 0;
  parts.forEach((p, k) => {
    const len = Math.round(secs[k] * rate);
    if (Array.isArray(p)) for (let i = 0; i < len; i++) x[at + i] = Math.sin(2 * Math.PI * p[0] * i / rate) * Math.min(1, i / fade, (len - 1 - i) / fade);
    at += len;
  });
  return { rate, channels: gain.map(g => x.map(v => v * g)) };
}
/** Un WAV PCM 16 bit, con quanti canali si vuole. */
export function wavFile({ rate, channels }) {
  const c = channels.length, n = channels[0].length, b = Buffer.alloc(44 + n * c * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(c, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * c * 2, 28); b.writeUInt16LE(c * 2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * c * 2, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[k][i])) * 32767), 44 + (i * c + k) * 2);
  return b;
}

/** Legge un WAV PCM 16 bit: intestazione e campioni (canale sinistro). */
export function readWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('non è un WAV');
  let o = 12, fmt = null, data = null;
  while (o < buf.length) {
    const id = buf.toString('ascii', o, o + 4), size = buf.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(o + 8), channels: buf.readUInt16LE(o + 10), rate: buf.readUInt32LE(o + 12), bits: buf.readUInt16LE(o + 22) };
    if (id === 'data') data = { offset: o + 8, size };
    o += 8 + size + (size % 2);
  }
  const frames = data.size / (fmt.channels * fmt.bits / 8);
  const left = new Float32Array(frames);
  for (let i = 0; i < frames; i++) left[i] = buf.readInt16LE(data.offset + i * fmt.channels * 2) / 32767;
  return { ...fmt, frames, duration: frames / fmt.rate, left, dataSize: data.size, riffSize: buf.readUInt32LE(4), fileSize: buf.length };
}

export function rms(samples, rate, from, to) {
  const a = Math.max(0, Math.floor(from * rate)), z = Math.min(samples.length, Math.floor(to * rate));
  let s = 0; for (let i = a; i < z; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, z - a));
}

/** Ampiezza di una frequenza in una finestra (correlazione con seno/coseno). */
export function toneLevel(samples, rate, freq, from, to) {
  const a = Math.floor(from * rate), z = Math.min(samples.length, Math.floor(to * rate));
  let re = 0, im = 0;
  for (let i = a; i < z; i++) { const ph = 2 * Math.PI * freq * i / rate; re += samples[i] * Math.cos(ph); im += samples[i] * Math.sin(ph); }
  return 2 * Math.hypot(re, im) / Math.max(1, z - a);
}
