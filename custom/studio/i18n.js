// Le prove del modello in Node non caricano la pagina né il dizionario.
export const uiText = globalThis.HSW?.uiText ?? ((parts, ...values) =>
  typeof parts === 'string' ? parts : parts.reduce((s, part, i) => s + values[i - 1] + part));
