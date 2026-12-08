import assert from 'assert';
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

import { flattenLayersVisualOrder, buildLayerVisualOrderMap } from '../src/services/LayerOrder.js';
const { CanvasMapEngine } = await import('../src/services/CanvasMapEngine.js');
const { PrintMapRenderer } = await import('../src/components/PrintComposer/PrintMapRenderer.js');
const { PrintViewResolver } = await import('../src/components/PrintComposer/PrintViewResolver.js');

console.log('🧪 Testando ordenação visual hierárquica de camadas (LayerOrder + CanvasMapEngine + PrintMapRenderer)...');

// 1. Camadas planas mantêm a ordem original
{
  const flat = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepStrictEqual(
    flattenLayersVisualOrder(flat).map(l => l.id),
    ['a', 'b', 'c']
  );
}

// 2. Subcamada fora de posição no array plano (ex: criada depois ou movida por drop-into) acompanha o pai na ordem visual
{
  const layers = [
    { id: 'grupo1', isGroup: true },
    { id: 'camadaA', parentId: null },
    { id: 'sub1', parentId: 'grupo1' },
    { id: 'sub2', parentId: 'grupo1' }
  ];
  assert.deepStrictEqual(
    flattenLayersVisualOrder(layers).map(l => l.id),
    ['grupo1', 'sub1', 'sub2', 'camadaA']
  );
  const map = buildLayerVisualOrderMap(layers);
  assert.strictEqual(map.get('sub1'), 1);
  assert.strictEqual(map.get('camadaA'), 3);
}

// 3. Proteção contra ciclo e parentId inexistente
{
  const cyclic = [
    { id: 'l1', parentId: 'l2' },
    { id: 'l2', parentId: 'l1' },
    { id: 'l3', parentId: 'nao_existe' }
  ];
  const ordered = flattenLayersVisualOrder(cyclic).map(l => l.id);
  assert.deepStrictEqual(ordered, ['l1', 'l2', 'l3']);
}

// 4. CanvasMapEngine.reorderLayers e renderFeatures aplicam zIndex na ordem visual (topo = maior zIndex)
{
  const zIndexes = new Map();
  let ensurePanesCalls = 0;
  const defs = new Map();
  const lm = {
    getLayerDef: (id) => defs.get(id),
    setLayerZIndex: (id, z) => {
      zIndexes.set(id, z);
      const d = defs.get(id);
      if (d) d.zIndex = z;
    },
    setLayerOpacity: () => {},
    setLayerBlocked: () => {},
    ensurePanes: () => { ensurePanesCalls++; }
  };
  const fakeEngine = Object.create(CanvasMapEngine.prototype);
  fakeEngine.host = {
    getLayerManager: () => lm,
    definirFeicoes: (id, _feicoes, opts) => {
      defs.set(id, { nome: opts.nome, zIndex: opts.zIndex, opacidade: opts.opacidade, interativo: opts.interativo });
      zIndexes.set(id, opts.zIndex);
    },
    aplicarLote: () => {},
    setLayerVisibility: () => {}
  };
  fakeEngine._applied = new Map();
  fakeEngine._features = [];
  fakeEngine._featureMap = new Map();
  fakeEngine._layers = [];
  fakeEngine._layerMap = new Map();
  fakeEngine.showPreviewGeometries = false;
  fakeEngine.individualPreviewToggles = new Set();

  const layers = [
    { id: 'g1', name: 'Grupo 1', isGroup: true },
    { id: 'c1', name: 'Camada 1', parentId: null },
    { id: 's1', name: 'Sub 1', parentId: 'g1' }
  ];
  fakeEngine.renderFeatures([], layers);
  assert.ok(zIndexes.get('s1') > zIndexes.get('c1'), 'Subcamada dentro de Grupo 1 deve ter zIndex maior que Camada 1 abaixo');

  // Reordena colocando Camada 1 no topo
  const reordered = [
    { id: 'c1', name: 'Camada 1', parentId: null },
    { id: 'g1', name: 'Grupo 1', isGroup: true },
    { id: 's1', name: 'Sub 1', parentId: 'g1' }
  ];
  fakeEngine.reorderLayers(reordered);
  assert.ok(zIndexes.get('c1') > zIndexes.get('s1'), 'Após mover Camada 1 para o topo, ela deve ter zIndex maior que Sub 1');
  assert.strictEqual(ensurePanesCalls, 1, 'reorderLayers deve chamar ensurePanes');
}

// 5. PrintMapRenderer.plan respeita ordem visual hierárquica
{
  const layers = [
    { id: 'g1', name: 'Grupo 1', isGroup: true, visible: true },
    { id: 'c1', name: 'Camada 1', parentId: null, visible: true, color: '#ff0000' },
    { id: 's1', name: 'Sub 1', parentId: 'g1', visible: true, color: '#0000ff' }
  ];
  const features = [
    { id: 'f_sub', layerId: 's1', type: 'Point', coordinates: [-23.5, -53.3], visible: true },
    { id: 'f_c1', layerId: 'c1', type: 'Point', coordinates: [-23.5, -53.3], visible: true }
  ];
  const resolveCtx = PrintViewResolver.prepare({ viewConfig: { followProject: true }, layers, features });
  const { items } = PrintMapRenderer.plan({ features, layers, resolveCtx });
  // Em Canvas 2D, o último item desenhado fica por cima: c1 está abaixo de s1, então f_c1 vem antes de f_sub
  assert.deepStrictEqual(items.map(i => i.f.id), ['f_c1', 'f_sub']);
}

console.log('✅ Todos os testes de ordenação visual das camadas passaram!');
