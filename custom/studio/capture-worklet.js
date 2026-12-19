// Hi-Storia Studio — presa continua del microfono in PCM (registrazione consecutiva).
//
// Gira nel thread audio. Converte i campioni in 16 bit e li manda a blocchi
// alla pagina. I comandi (registra, pausa, taglio, chiusura) arrivano fra un
// blocco di 128 campioni e il successivo: ogni campione finisce in una sola
// take. Il segnale «cut» viaggia sulla stessa porta dei campioni, quindi la
// pagina sa con esattezza dove finisce una take e comincia la successiva.
class HsCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.rec = !!(options && options.processorOptions && options.processorOptions.recording);
    this.buf = new Int16Array(4096);
    this.n = 0;
    this.alive = true;
    this.port.onmessage = e => {
      const t = e.data && e.data.type;
      if (t === 'record') this.rec = true;
      else if (t === 'pause') { this.flush(); this.rec = false; }
      else if (t === 'cut') { this.flush(); this.port.postMessage({ cut: true }); }
      else if (t === 'close') { this.flush(); this.rec = false; this.alive = false; }
    };
  }
  flush() {
    if (!this.n) return;
    const out = this.buf.slice(0, this.n);
    this.n = 0;
    this.port.postMessage({ pcm: out }, [out.buffer]);
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.rec && ch) {
      for (let i = 0; i < ch.length; i++) {
        const s = ch[i] > 1 ? 1 : ch[i] < -1 ? -1 : ch[i];
        this.buf[this.n++] = Math.round(s * 32767);
        if (this.n === this.buf.length) this.flush();
      }
    }
    return this.alive;
  }
}
registerProcessor('hs-capture', HsCapture);
