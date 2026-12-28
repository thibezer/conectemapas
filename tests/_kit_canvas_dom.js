/* DOM mínimo para importar `@thibezer/ui-components-kit/canvas` (leitor de DXF) em Node puro.
   Importe antes de qualquer uso do DxfImporter. */
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext() { return null; }, addEventListener() {}, classList: { add() {}, remove() {} } });
globalThis.window ??= globalThis;
globalThis.screen ??= {};
globalThis.document ??= {
  documentElement: el(), head: el(), body: el(), createElement: el, createElementNS: el,
  addEventListener() {}, querySelector() { return null; }, getElementById() { return null; }
};
await import('@thibezer/ui-components-kit/canvas');
