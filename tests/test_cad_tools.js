// Ferramentas de edição do componente (girar, matriz, aparar...): o resultado volta para as feições do app.
const noop = () => {};
globalThis.window = {
  addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1,
  screen: { deviceXDPI: 1, logicalXDPI: 1 }, location: { hostname: 'localhost', search: '' },
  requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: noop
};
globalThis.document = {
  createElement: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop, appendChild: noop, addEventListener: noop }),
  documentElement: { style: {} }, body: {}, addEventListener: noop, removeEventListener: noop,
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
};
globalThis.HTMLElement = class {};
globalThis.customElements = { define: noop, get: () => null };
globalThis.CSSStyleSheet = class { replaceSync() {} };

import assert from 'assert';

const { CanvasMapEngine } = await import('../src/services/CanvasMapEngine.js');
const { PrintViewResolver } = await import('../src/components/PrintComposer/PrintViewResolver.js');
const { PrintMapRenderer } = await import('../src/components/PrintComposer/PrintMapRenderer.js');

console.log('🧪 Iniciando testes das ferramentas CAD no adaptador...');

const square = [[-23.5, -46.6], [-23.5, -46.599], [-23.501, -46.599], [-23.501, -46.6]];
const poly = { id: 'a', name: 'Lote', type: 'Polygon', layerId: 'l1', coordinates: square, style: { strokeColor: '#111111' }, properties: { matricula: '1' } };

let result = null;
const removed = [];
const engine = Object.create(CanvasMapEngine.prototype);
engine._featureMap = new Map([[poly.id, poly]]);
engine.host = { removerFeicao: (layerId, id) => removed.push(id) };
engine.onFeaturesTransformed = (r) => { result = r; };

// matriz: a cópia vira feição nova do app, herdando estilo e atributos da origem
engine._handleKitTransform('matriz', [{ id: 'a-m1_2', camadaId: 'l1', geometria: { tipo: 'Polygon', aneis: [square] }, estilo: {} }]);
assert.strictEqual(result.updated.length, 0);
assert.strictEqual(result.created.length, 1);
assert.ok(result.created[0].id.startsWith('feat-cad-'));
assert.strictEqual(result.created[0].name, 'Lote');
assert.strictEqual(result.created[0].properties.matricula, '1');
assert.strictEqual(result.created[0].style.strokeColor, '#111111');
assert.deepStrictEqual(removed, ['a-m1_2'], 'a cópia do componente é descartada');

// hachura: fica no estilo da feição
engine._handleKitTransform('hachura', [{ id: 'a', camadaId: 'l1', geometria: { tipo: 'Polygon', aneis: [square] }, estilo: { hachura: { angulo: 45 } } }]);
assert.strictEqual(result.updated[0].id, 'a');
assert.deepStrictEqual(result.updated[0].style.hatch, { angulo: 45 });
assert.strictEqual(poly.style.hatch, undefined, 'a feição original não é alterada no lugar');

// aparar um polígono vira linha: sem área
engine._featureMap.set('a', { ...poly, properties: { 'Área (m²)': '1 m²' } });
engine._handleKitTransform('aparar', [{ id: 'a', camadaId: 'l1', geometria: { tipo: 'LineString', coordenadas: square }, estilo: {} }]);
assert.strictEqual(result.updated[0].type, 'LineString');
assert.strictEqual(result.updated[0].properties['Área (m²)'], undefined);

// linha de várias partes: não grava (apagaria as outras partes) e devolve a original ao mapa
const multi = { id: 'm', type: 'LineString', layerId: 'l1', coordinates: [square.slice(0, 2), square.slice(2)] };
engine._featureMap.set('m', multi);
engine._applied = new Map();
let restored = null;
engine.updateFeature = (f) => { restored = f; };
result = null;
engine._handleKitTransform('mover', [{ id: 'm', camadaId: 'l1', geometria: { tipo: 'LineString', coordenadas: square }, estilo: {} }]);
assert.strictEqual(result, null);
assert.strictEqual(restored, multi);

console.log('✔ Ferramentas CAD no adaptador passaram');

// ---- hachura na impressão ----
const hatched = { ...poly, style: { strokeColor: '#111111', hatch: { angulo: 30, espacamentoMetros: 10, cruzada: true } } };
const g = PrintViewResolver.graphicsOf(hatched, { color: '#00ff00' });
assert.deepStrictEqual([g.hatch.color, g.hatch.angle, g.hatch.spacingM, g.hatch.cross], ['#111111', 30, 10, true]);
assert.strictEqual(PrintViewResolver.graphicsOf(poly, {}).hatch, null);
assert.strictEqual(PrintViewResolver.graphicsOf(hatched, {}, [{ fill: { pattern: 'solido' } }]).hatch, null, 'o ajuste da vista manda');

let spacing = null;
const real = PrintMapRenderer.drawHatch;
PrintMapRenderer.drawHatch = (ctx, polys, gfx) => { spacing = gfx.fill.hatch.spacingMm; };
PrintMapRenderer.drawFeatureHatch(null, [], g, 4, 2); // 10 m x 2 px/m = 20 px = 5 mm no papel
assert.strictEqual(spacing, 5);
PrintMapRenderer.drawFeatureHatch(null, [], g, 4); // legenda: sem escala, espaçamento padrão
assert.strictEqual(spacing, 1.5);
PrintMapRenderer.drawHatch = real;

console.log('✔ Hachura na impressão passou');
