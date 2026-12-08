// Testes de integração para novidades do @thibezer/ui-components-kit v2.42.0:
// - <ui-camadas>: traçado (strokeWidth/dashArray), grupos/subcamadas/reparent, seleção múltipla e proteção da última camada
// - <ui-canvas-cad>: 9 filtros OSNAP individuais, persistência e popover da DrawingToolbar
// - Nuvem/Sync: LayerVisibility, FeatureSyncController (createFeature / applyRemoteDeltas / layer:deleted) e public/api.php v11

import assert from 'assert';
import fs from 'fs';
import module from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { shortCircuit: true, format: 'module', source: '' };
      }
      return nextLoad(url, context);
    }
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Mock simples de localStorage
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear()
};

const noop = () => {};
class MockElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.style = { setProperty: noop, removeProperty: noop };
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.classList = {
      _set: new Set(),
      add: (...c) => c.forEach(x => this.classList._set.add(x)),
      remove: (...c) => c.forEach(x => this.classList._set.delete(x)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (this.classList._set.has(c)) this.classList._set.delete(c);
          else this.classList._set.add(c);
        } else if (force) this.classList._set.add(c);
        else this.classList._set.delete(c);
      },
      contains: (c) => this.classList._set.has(c)
    };
    this.isConnected = true;
    this.innerHTML = '';
    this.textContent = '';
    this.offsetTop = 10;
    this.offsetHeight = 180;
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  toggleAttribute(k, force) {
    if (force) this.setAttribute(k, '');
    else this.attributes.delete(k);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const arr = this.listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }
  dispatchEvent(ev) {
    for (const fn of this.listeners.get(ev.type) || []) fn(ev);
    return true;
  }
  appendChild(c) { this.children.push(c); return c; }
  insertBefore(c) { this.children.unshift(c); return c; }
  remove() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  focus() {}
  getBoundingClientRect() { return { top: 10, left: 10, bottom: 300, right: 200 }; }
}

const byId = new Map();
globalThis.window = {
  addEventListener: noop,
  removeEventListener: noop,
  devicePixelRatio: 1,
  innerHeight: 900,
  screen: { deviceXDPI: 1, logicalXDPI: 1 },
  location: { hostname: 'localhost', search: '' },
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
  cancelAnimationFrame: noop
};
globalThis.document = {
  createElement: (tag) => new MockElement(tag),
  documentElement: { style: {} },
  body: { contains: () => true, appendChild: noop, classList: { contains: () => false } },
  activeElement: null,
  addEventListener: noop,
  removeEventListener: noop,
  getElementById: (id) => byId.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => []
};
globalThis.HTMLElement = class {};
globalThis.customElements = { define: noop, get: () => null };
globalThis.CSSStyleSheet = class { replaceSync() {} };

const { FeatureStyle } = await import('../src/services/FeatureStyle.js');
const { CanvasMapEngine, SNAP_TYPES, DEFAULT_SNAP_TYPES } = await import('../src/services/CanvasMapEngine.js');
const { FeatureSyncController } = await import('../src/controllers/FeatureSyncController.js');
const { ProjectActionsController } = await import('../src/controllers/ProjectActionsController.js');
const { LayerTreeTab } = await import('../src/components/LayerPanel/LayerTreeTab.js');
const { LayerPanel } = await import('../src/components/LayerPanel.js');
const { NewLayerModal } = await import('../src/components/Modals/NewLayerModal.js');
const { DrawingToolbar } = await import('../src/components/DrawingToolbar.js');
const { changedLayers, baselineFrom } = await import('../src/services/Storage/LayerVisibility.js');

console.log('🧪 Iniciando testes de integração @thibezer/ui-components-kit v2.42.0...');

// 1. FeatureStyle + CanvasMapEngine._layerSignature + setLayerStroke
console.log('  1. Herança de traçado (strokeWidth / dashArray) em FeatureStyle e CanvasMapEngine...');
{
  const layer = { id: 'l1', name: 'Divisas', color: '#38bdf8', strokeWidth: 4.5, dashArray: '6, 6' };
  const fInherit = { id: 'f1', type: 'LineString', layerId: 'l1', coordinates: [[0, 0], [0.01, 0.01]] };
  const fOverride = {
    id: 'f2', type: 'Polygon', layerId: 'l1',
    coordinates: [[0, 0], [0.01, 0], [0.01, 0.01]],
    style: { strokeWidth: 1.5, strokeDashArray: '2, 4' }
  };

  const st1 = FeatureStyle.base(fInherit, layer);
  assert.strictEqual(st1.stroke.width, 4.5, 'feição sem strokeWidth herda da camada');
  assert.strictEqual(st1.stroke.dash, '6, 6', 'feição sem strokeDashArray herda da camada');

  const st2 = FeatureStyle.base(fOverride, layer);
  assert.strictEqual(st2.stroke.width, 1.5, 'estilo próprio da feição prevalece sobre camada');
  assert.strictEqual(st2.stroke.dash, '2, 4', 'tracejado próprio da feição prevalece sobre camada');

  const engine = Object.create(CanvasMapEngine.prototype);
  const sigBefore = engine._layerSignature(layer);
  const sigWidthChanged = engine._layerSignature({ ...layer, strokeWidth: 6 });
  const sigDashChanged = engine._layerSignature({ ...layer, dashArray: '8, 4, 2, 4' });
  assert.notStrictEqual(sigBefore, sigWidthChanged, '_layerSignature detecta alteração de strokeWidth');
  assert.notStrictEqual(sigBefore, sigDashChanged, '_layerSignature detecta alteração de dashArray');

  let rendered = false;
  engine._layerMap = new Map([['l1', layer]]);
  engine._features = [fInherit];
  engine._layers = [layer];
  engine.renderFeatures = () => { rendered = true; };
  engine.setLayerStroke('l1', 7, '2, 4');
  assert.strictEqual(layer.strokeWidth, 7);
  assert.strictEqual(layer.dashArray, '2, 4');
  assert.strictEqual(rendered, true, 'setLayerStroke solicita renderização do mapa');

  engine.activeDrawingLayer = layer;
  engine.activeDrawingStyles = {};
  const shape = engine._shapeStyle();
  assert.strictEqual(shape.strokeWidth, 7, '_shapeStyle herda strokeWidth da camada ativa');
  assert.strictEqual(shape.strokeDashArray, '2, 4', '_shapeStyle herda dashArray da camada ativa');
}

// 2. Filtros OSNAP (9 tipos) no CanvasMapEngine + DrawingToolbar
console.log('  2. Filtros individuais de OSNAP (CanvasMapEngine + DrawingToolbar)...');
{
  localStorage.clear();
  assert.strictEqual(SNAP_TYPES.length, 9, 'todos os 9 modos de OSNAP da v2.42.0 expostos');
  assert.strictEqual(DEFAULT_SNAP_TYPES.centroGeometrico, false, 'centroGeometrico inicia desligado como no kit');

  const hostCalls = [];
  const fakeHost = new MockElement('ui-canvas-cad');
  fakeHost.snapLigado = true;
  fakeHost.definirSnap = (v) => { fakeHost.snapLigado = v; };
  fakeHost.definirTiposSnap = (t) => hostCalls.push({ fn: 'definirTiposSnap', t });
  fakeHost.definirTipoSnap = (k, v) => hostCalls.push({ fn: 'definirTipoSnap', k, v });

  const eng = Object.create(CanvasMapEngine.prototype);
  eng.host = fakeHost;
  eng._disposers = [];
  eng.snappingEnabled = true;
  eng.snapTypes = eng._loadSnapTypes();
  const notified = [];
  eng.onSnapTypesChange = (t) => notified.push(t);
  CanvasMapEngine.prototype._bindKitEvents = function () {
    this._on('cad-snap-tipos', (e) => {
      const incoming = e.detail?.tipos;
      if (incoming && typeof incoming === 'object') {
        this.snapTypes = this._sanitizeSnapTypes(incoming);
        this._persistSnapTypes();
        this.onSnapTypesChange?.(this.getSnapTypes());
      }
    });
  };
  eng._bindKitEvents();

  const updated = eng.setSnapType('centroGeometrico', true);
  assert.strictEqual(updated.centroGeometrico, true);
  assert.strictEqual(hostCalls.at(-1).fn, 'definirTipoSnap');
  assert.strictEqual(hostCalls.at(-1).k, 'centroGeometrico');
  assert.strictEqual(notified.length, 1);

  const persisted = JSON.parse(localStorage.getItem('cm_snap_types'));
  assert.strictEqual(persisted.centroGeometrico, true, 'preferência OSNAP persistida em localStorage');

  eng.setSnapTypes({ aresta: false, vertice: true });
  assert.strictEqual(eng.getSnapTypes().aresta, false);
  assert.strictEqual(hostCalls.at(-1).fn, 'definirTiposSnap');

  // Evento vindo do próprio componente <ui-canvas-cad>
  fakeHost.dispatchEvent({ type: 'cad-snap-tipos', detail: { tipos: { tangente: false } } });
  assert.strictEqual(eng.getSnapTypes().tangente, false);

  // DrawingToolbar OSNAP popover & filtro de grupos no dropdown
  let snapChangedFromToolbar = null;
  const tb = new DrawingToolbar({
    initialSnapTypes: eng.getSnapTypes(),
    getLayers: () => [
      { id: 'grp-1', name: 'Grupo Pai', isGroup: true, color: '#888888' },
      { id: 'lay-1', name: 'Lotes', parentId: 'grp-1', color: '#00E08A' }
    ],
    onSnapTypesChange: (t) => { snapChangedFromToolbar = t; }
  });
  const tbEl = new MockElement('div');
  const snapBtn = new MockElement('button');
  const snapCount = new MockElement('span');
  const snapPopover = new MockElement('div');
  const snapList = new MockElement('div');
  const snapStatus = new MockElement('div');
  const paleta = new MockElement('ui-paleta-ferramentas');
  const dropdownList = new MockElement('div');
  const dropdownMenu = new MockElement('div');
  const dropdownBadge = new MockElement('span');
  const pill = new MockElement('div');

  const mapSel = {
    '#cm-paleta-ferramentas': paleta,
    '#cm-snap-options-btn': snapBtn,
    '#cm-snap-options-count': snapCount,
    '#cm-snap-popover': snapPopover,
    '#cm-snap-popover-list': snapList,
    '#cm-snap-popover-status': snapStatus,
    '#cm-layer-dropdown-list': dropdownList,
    '#cm-layer-dropdown-menu': dropdownMenu,
    '#cm-layer-dropdown-badge': dropdownBadge,
    '#cm-active-layer-pill': pill
  };
  tb.container = {
    querySelector: (s) => mapSel[s] || null,
    querySelectorAll: () => []
  };
  tb.paleta = paleta;
  tb.bindEvents();

  tb.openSnapMenu();
  assert.strictEqual(tb.isSnapMenuOpen, true);
  assert.ok(snapList.innerHTML.includes('data-snap-type="centroGeometrico"'), 'popover lista centroGeometrico');
  assert.ok(snapList.innerHTML.includes('data-snap-type="perpendicular"'), 'popover lista perpendicular');
  assert.ok(snapList.innerHTML.includes('data-snap-type="tangente"'), 'popover lista tangente');

  snapPopover.dispatchEvent({
    type: 'click',
    stopPropagation: noop,
    target: { closest: (sel) => (sel === '[data-snap-preset]' ? { getAttribute: () => 'all' } : null) }
  });
  assert.strictEqual(Object.values(snapChangedFromToolbar).every(Boolean), true, 'preset Todos habilita todos 9 modos');

  // openLayerMenu não exibe isGroup quando há camada normal
  tb.openLayerMenu();
  assert.strictEqual(dropdownBadge.textContent, '1', 'dropdown rápido conta somente camadas desenháveis');
  assert.ok(!dropdownList.innerHTML.includes('grp-1') && dropdownList.innerHTML.includes('lay-1'));
}

// 3. LayerTreeTab (v2.42.0): traçado, grupos, subcamadas, reparent, seleção múltipla e proteção da última camada
console.log('  3. LayerTreeTab e ProjectActionsController (traçado, hierarquia, última camada)...');
{
  const el = new MockElement('ui-camadas');
  el.camadas = [];
  el.feicoes = [];
  el.expandedLayers = new Set();
  el.selectedFeatureIds = new Set();
  el.selectedLayerIds = new Set();
  el.definirCamadas = (layers, feats) => {
    el.camadas = layers.map(l => ({ ...l }));
    el.feicoes = feats || [];
    for (const l of el.camadas) el.expandedLayers.add(l.id);
  };
  el.removerCamada = (id) => {
    el.camadas = el.camadas.filter(c => c.id !== id);
  };
  el.selecionarCamadas = (ids) => {
    el.selectedLayerIds = new Set(ids);
  };
  el.selecionarFeicoes = noop;
  byId.set('cm-ui-camadas', el);

  const mockApp = {
    projectId: 'p-test',
    projectName: 'P Teste',
    currentBasemap: 'satelite',
    layers: [
      { id: 'layer-1', name: 'Camada 1', color: '#00E08A', visible: true, opacity: 1, locked: false, order: 0 },
      { id: 'layer-2', name: 'Camada 2', color: '#38bdf8', visible: true, opacity: 1, locked: false, order: 1 }
    ],
    activeLayerId: 'layer-1',
    features: [],
    auditLog: [],
    pushHistory: noop,
    getLayersWithCounts: function () { return this.layers; },
    setActiveLayer: function (id) { this.activeLayerId = id; },
    refreshMapAndTable: function () { this.layerPanel.updateLayers(this.layers, this.features); },
    saveMetadata: noop
  };

  let strokeEvent = null;
  let layersSelectEvent = null;
  let addLayerArgs = null;
  let addGroupArgs = null;
  let reparentArgs = null;

  const panel = new LayerPanel({
    app: mockApp,
    layers: mockApp.layers,
    features: mockApp.features,
    activeLayerId: mockApp.activeLayerId,
    onLayerStrokeChange: (...args) => { strokeEvent = args; },
    onLayersSelect: (...args) => { layersSelectEvent = args; },
    onAddLayer: (opts) => { addLayerArgs = opts; },
    onAddLayerGroup: (opts) => { addGroupArgs = opts; },
    onLayerReparent: (...args) => { reparentArgs = args; },
    onLayerDelete: (id) => ProjectActionsController.deleteLayer(mockApp, id)
  });
  panel.container = { querySelector: (s) => (s === '#cm-ui-camadas' ? el : null) };
  mockApp.layerPanel = panel;

  LayerTreeTab.bindEvents(panel);

  // ui-camada-tracado
  el.dispatchEvent({ type: 'ui-camada-tracado', detail: { camadaId: 'layer-1', strokeWidth: 5, dashArray: '6, 6' } });
  assert.strictEqual(mockApp.layers[0].strokeWidth, 5);
  assert.strictEqual(mockApp.layers[0].dashArray, '6, 6');
  assert.deepStrictEqual(strokeEvent, ['layer-1', 5, '6, 6', undefined, undefined]);

  // ui-camadas-selecionadas
  el.dispatchEvent({ type: 'ui-camadas-selecionadas', detail: { camadasIds: ['layer-1', 'layer-2'], camadas: mockApp.layers } });
  assert.deepStrictEqual(Array.from(panel.selectedLayerIds), ['layer-1', 'layer-2']);
  assert.strictEqual(layersSelectEvent[0].length, 2);

  // ui-camada-grupo-adicionar & ui-camada-adicionar { parentId } & reparent
  el.dispatchEvent({ type: 'ui-camada-grupo-adicionar', detail: { isGroup: true } });
  assert.strictEqual(addGroupArgs.isGroup, true);
  el.dispatchEvent({ type: 'ui-camada-adicionar', detail: { parentId: 'grp-1' } });
  assert.strictEqual(addLayerArgs.parentId, 'grp-1');
  el.dispatchEvent({ type: 'ui-camada-mover-hierarquia', detail: { camadaId: 'layer-2', novoParentId: 'grp-1', parentAnteriorId: null } });
  assert.strictEqual(mockApp.layers[1].parentId, 'grp-1');
  assert.strictEqual(reparentArgs[1], 'grp-1');

  // NewLayerModal passa parentId & isGroup no save e openNewLayerModal configura títulos
  let savedModalLayer = null;
  const nlm = new NewLayerModal({ onSave: (d) => { savedModalLayer = d; } });
  const modalMock = new MockElement('ui-modal');
  modalMock.abrir = noop;
  modalMock.fechar = noop;
  const nameMock = new MockElement('ui-campo-texto');
  nameMock.value = '';
  const saveBtnMock = new MockElement('ui-botao-primario');
  const formMock = new MockElement('form');
  byId.set('modal-new-layer', modalMock);
  byId.set('new-layer-name', nameMock);
  byId.set('btn-save-new-layer', saveBtnMock);
  nlm.container = {
    querySelector: (s) => (s === '#modal-new-layer' ? modalMock : s === '#form-new-layer' ? formMock : s === '#btn-save-new-layer' ? saveBtnMock : s === '#new-layer-name' ? nameMock : null),
    querySelectorAll: () => []
  };
  nlm.bindEvents();
  nlm.open('Grupo Drenagem', { isGroup: true });
  assert.strictEqual(modalMock.getAttribute('titulo'), '📂 Novo Grupo de Camadas');
  nameMock.value = 'Grupo Drenagem';
  saveBtnMock.dispatchEvent({ type: 'click', preventDefault: noop });
  assert.strictEqual(savedModalLayer.isGroup, true);
  assert.strictEqual(savedModalLayer.parentId, null);

  // ProjectActionsController.createLayer cria grupo e subcamada sem ativar grupo
  const grp = ProjectActionsController.createLayer(mockApp, { name: 'Infra', color: '#888888', isGroup: true });
  assert.strictEqual(grp.isGroup, true);
  assert.strictEqual(mockApp.activeLayerId, 'layer-1', 'criar grupo não rouba camada vetorial ativa');
  const sub = ProjectActionsController.createLayer(mockApp, { name: 'Redes', color: '#ff0000', parentId: grp.id });
  assert.strictEqual(sub.parentId, grp.id);
  assert.strictEqual(mockApp.activeLayerId, sub.id);

  // Excluir grupo pai promove subcamada filha para raiz
  ProjectActionsController.deleteLayer(mockApp, grp.id);
  assert.strictEqual(mockApp.layers.some(l => l.id === grp.id), false);
  assert.strictEqual(sub.parentId, null, 'subcamada é promovida ao excluir o pai');

  // Simular exclusão múltipla pelo rodapé até tentar remover a última camada vetorial:
  // O componente dispara ui-camada-excluida + removerCamada() em lote no mesmo tick; scheduleResync restaura a última camada.
  mockApp.layers = [
    { id: 'layer-1', name: 'Camada 1', color: '#00E08A', visible: true, opacity: 1, locked: false, order: 0 },
    { id: 'layer-2', name: 'Camada 2', color: '#38bdf8', visible: true, opacity: 1, locked: false, order: 1 }
  ];
  panel.updateLayers(mockApp.layers, mockApp.features);

  for (const id of ['layer-1', 'layer-2']) {
    el.dispatchEvent({ type: 'ui-camada-excluida', detail: { camadaId: id } });
    el.removerCamada(id); // comportamento interno do <ui-camadas>
  }
  await new Promise(resolve => queueMicrotask(resolve));
  assert.strictEqual(mockApp.layers.length, 1);
  assert.strictEqual(el.camadas.length, 1, 'scheduleResync impede que a última camada suma do DOM do <ui-camadas>');
  assert.strictEqual(el.camadas[0].id, 'layer-2');

  // Arraste em lote de feições (v2.42.1): múltiplos ui-feicao-movida no mesmo tick viram um moveToLayer em lote
  let batchMoveCall = null;
  mockApp.batchActions = {
    moveToLayer: (ids, target) => { batchMoveCall = { ids, target }; }
  };
  panel.features = [
    { id: 'f1', layerId: 'layer-1', name: 'F1' },
    { id: 'f2', layerId: 'layer-1', name: 'F2' }
  ];
  el.dispatchEvent({ type: 'ui-feicao-movida', detail: { feicaoId: 'f1', camadaDestinoId: 'layer-2' } });
  el.dispatchEvent({ type: 'ui-feicao-movida', detail: { feicaoId: 'f2', camadaDestinoId: 'layer-2' } });
  await new Promise(resolve => queueMicrotask(resolve));
  assert.deepStrictEqual(batchMoveCall, { ids: ['f1', 'f2'], target: 'layer-2' }, 'arraste em lote usa batchActions.moveToLayer');
}

// 4. Sync Controller + LayerVisibility + api.php v11
console.log('  4. LayerVisibility, FeatureSyncController e schema v11 em public/api.php...');
{
  const app = {
    projectId: 'p-sync',
    projectName: 'Sync',
    currentBasemap: 'satelite',
    activeLayerId: 'l1',
    layers: [{ id: 'l1', name: 'Vias', color: '#00E08A', visible: true, opacity: 1, strokeWidth: 4, dashArray: '8, 4, 2, 4' }],
    features: [],
    mapEngine: {
      addFeature: noop,
      setLayerColor: noop,
      setLayerStrokeCalls: [],
      setLayerStroke: function (id, w, d) { this.setLayerStrokeCalls.push({ id, w, d }); }
    },
    layerPanel: { updateLayers: noop, setSelectedFeature: noop },
    saveFeature: noop,
    pushHistory: noop,
    updateHUD: noop,
    getLayersWithCounts: function () { return this.layers; }
  };

  // Nova feição herda strokeWidth e dashArray da camada ativa
  const created = FeatureSyncController.createFeature(app, {
    type: 'LineString',
    coordinates: [[0, 0], [0.01, 0.01]]
  }, { skipHistory: true, skipSave: true, broadcastCollab: false });
  assert.strictEqual(created.style.strokeWidth, 4);
  assert.strictEqual(created.style.strokeDashArray, '8, 4, 2, 4');

  // LayerVisibility detecta alteração de hierarquia/traçado
  const base = baselineFrom(app.layers);
  assert.deepStrictEqual(
    changedLayers([{ ...app.layers[0], parentId: 'g1', strokeWidth: 5 }], base).map(l => l.id),
    ['l1']
  );

  // applyRemoteDeltas reconcilia parentId, isGroup, strokeWidth e dashArray
  FeatureSyncController.applyRemoteDeltas(app, {
    layers: [{ id: 'l1', name: 'Vias', color: '#00E08A', order: 0, parentId: 'g1', isGroup: false, strokeWidth: 6.5, dashArray: '2, 4' }]
  });
  assert.strictEqual(app.layers[0].parentId, 'g1');
  assert.strictEqual(app.layers[0].strokeWidth, 6.5);
  assert.strictEqual(app.layers[0].dashArray, '2, 4');
  assert.strictEqual(app.mapEngine.setLayerStrokeCalls.length, 1);

  const apiPhp = fs.readFileSync(path.join(ROOT, 'public/api.php'), 'utf8');
  assert.match(apiPhp, /define\('CM_SCHEMA_VERSION',\s*11\)/, 'CM_SCHEMA_VERSION incrementada para 11');
  assert.match(apiPhp, /parent_id\s+VARCHAR\(64\)/, 'DDL cm_layers possui parent_id');
  assert.match(apiPhp, /is_group\s+TINYINT\(1\)/, 'DDL cm_layers possui is_group');
  assert.match(apiPhp, /stroke_width\s+FLOAT/, 'DDL cm_layers possui stroke_width');
  assert.match(apiPhp, /dash_array\s+VARCHAR\(64\)/, 'DDL cm_layers possui dash_array');
  assert.match(apiPhp, /order_idx AS `order`, updated_at, rev, deleted/, 'preserva contrato de select para pull_changes');
}

console.log('✅ Todos os testes de integração da v2.42.0 passaram!');
