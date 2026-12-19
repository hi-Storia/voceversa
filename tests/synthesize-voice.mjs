// Solo per le prove, eseguito in un processo Node separato. Non è incluso in dist/.
// eSpeak NG, voce italiana, port Emscripten di Echogarden (GPL-3.0).
// https://github.com/echogarden-project/espeak-ng-emscripten
// Frasi tratte dai due copioni di esempio (CC0). Su stdout solo PCM s16le mono.
import loadEngine from '@echogarden/espeak-ng-emscripten';

const lines = {
  'mattina-a': 'Era una mattina come tante altre. Le botteghe stavano aprendo e la piazza cominciava ad animarsi. Il fornaio sistemava le ceste sul banco.',
  'mattina-b': 'Nessuno poteva immaginare quello che sarebbe successo di lì a poche ore.',
  'mattina-c': 'Quel giorno avrebbe cambiato la storia della città.',
  'porto-a': 'La sera scendeva sul porto. Le barche rientravano lente, una dietro l’altra, e i pescatori si chiamavano da una banchina all’altra.',
  'porto-b': 'Poi il vento cambiò. Arrivò dal mare, freddo, e fece sbattere le vele ancora aperte.',
  'porto-c': 'Qualcuno corse a chiudere le imposte. Una porta sbatté più volte, lontano.',
  'porto-d': 'Quando la campana suonò, la piazza era ormai vuota.'
};
const name = process.argv[2];
if (!Object.hasOwn(lines, name)) throw new Error('Voce di prova sconosciuta');
const engine = await loadEngine();
const voice = new engine.eSpeakNGWorker();
if (voice.set_voice('it', 'it', 0, 0, 0) !== 0 || voice.get_samplerate() !== 22050) {
  throw new Error('Voce italiana a 22050 Hz non disponibile');
}
voice.set_rate(162);
// La prima lettura viene attenuata di 10 dB nel test di uniformazione.
// A livello nominale (~−21.5 LUFS) resta entro il limite di +12 dB.
// Le altre hanno margine anche per la variante con +3 dB.
voice.set_volume(name === 'mattina-a' ? 100 : 85);
const blocks = [];
voice.synthesize(lines[name], samples => {
  if (samples.length) blocks.push(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
});
if (!blocks.length) throw new Error('Sintesi senza campioni');
process.stdout.write(Buffer.concat(blocks));
