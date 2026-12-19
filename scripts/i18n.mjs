// Le frasi italiane restano nei punti di utilizzo. Si controllano soltanto i
// letterali marcati uiText, mai testo di documenti, valori del modello o nomi.
import { parse } from 'acorn';
import { simple } from 'acorn-walk';

export function checkMessages(source, file, dictionary, fail) {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const check = (node, key) => {
    const error = reason => fail(`${file}:${node.loc.start.line} — ${reason}: ${key?.slice(0, 100)}`);
    if (typeof key !== 'string') return error('uiText richiede una stringa letterale');
    const value = dictionary[key];
    if (typeof value !== 'string' || !value.trim()) return error('Traduzione inglese mancante');
    const slots = s => (s.match(/\{\d+\}/g) || []).sort().join();
    const tags = s => (s.match(/<\/?[a-z][^>]*>/gi) || []).join().replace(/aria-label="(Chiudi|Close)"/g, 'aria-label');
    if (slots(key) !== slots(value) || tags(key) !== tags(value)) error('Segnaposto o markup diversi');
  };
  simple(tree, {
    CallExpression(node) {
      if (node.callee.name === 'uiText') check(node, node.arguments[0]?.value);
    },
    TaggedTemplateExpression(node) {
      if (node.tag.name === 'uiText') check(node, node.quasi.quasis
        .map((q, i) => (i ? `{${i - 1}}` : '') + q.value.cooked).join(''));
    }
  });
}
