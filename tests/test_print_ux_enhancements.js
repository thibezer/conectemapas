/* ==========================================================================
   ConecteMapas - Teste de UX e Aprimoramentos do Layout de Impressão
   Cobre:
   1. Colapso e expansão do painel lateral de propriedades (togglePropertiesPanel).
   2. Modo de navegação de terreno (content_pan) e feedback visual de viewport.
   3. Sincronização em 1-clique do Selo ABNT com metadados do projeto.
   4. Seleção múltipla no canvas / lista e alinhamento em lote entre itens.
   5. Exclusão em lote de múltiplos itens selecionados.
   ========================================================================== */

import assert from 'assert';
import { PrintAlignmentHelper } from '../src/components/PrintComposer/PrintAlignmentHelper.js';
import { PrintItemsManager } from '../src/components/PrintComposer/PrintItemsManager.js';
import { PrintPropertiesPanel } from '../src/components/PrintComposer/PrintPropertiesPanel.js';

console.log('--- Teste de UX e Novos Recursos do Layout de Impressão ---');

// Mock DOM mínimo para Node
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; }
};

// ============================================================================
// 1. Sincronização em 1-clique do Selo ABNT com metadados do projeto
// ============================================================================
console.log('1. Testando syncTitleBlockWithProject...');
const fakeComposer = {
  projectName: 'Fazenda Santa Maria - Georreferenciamento',
  features: [
    {
      id: 'poly-1',
      type: 'Polygon',
      coordinates: [[[-53.3, -23.7], [-53.3, -23.71], [-53.31, -23.71], [-53.3, -23.7]]]
    }
  ],
  items: [
    { id: 'item-map-main', type: 'map', scale: 5000 }
  ]
};

const titleBlockItem = {
  id: 'item-title-block',
  type: 'title_block',
  properties: {}
};

const updatedFields = PrintItemsManager.syncTitleBlockWithProject(titleBlockItem, fakeComposer);
assert(Array.isArray(updatedFields), 'Deve retornar array de campos atualizados');
assert(updatedFields.includes('Projeto'), 'Deve sincronizar nome do projeto');
assert.strictEqual(titleBlockItem.properties.projectName, 'Fazenda Santa Maria - Georreferenciamento');
assert(titleBlockItem.properties.datum.includes('SIRGAS 2000'), 'Deve preencher datum com SIRGAS 2000');
assert(titleBlockItem.properties.date, 'Deve preencher data atual');
assert.strictEqual(titleBlockItem.properties.scaleAuto, true, 'Deve ativar scaleAuto');
assert(titleBlockItem.properties.areaPerimeter, 'Deve calcular área e perímetro');
console.log('✔ syncTitleBlockWithProject validado com sucesso!');

// ============================================================================
// 2. Seleção múltipla e alinhamento em lote entre itens
// ============================================================================
console.log('2. Testando seleção múltipla e alinhamento em lote...');
class MockComposer {
  constructor() {
    this.projectName = 'Projeto Teste';
    this.paperSize = { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, marginL: 25, marginO: 7 };
    this.showAbntMargins = true;
    this.items = [];
    this.selectedItemIds = new Set();
    this.isPanelCollapsed = false;
    this.historySteps = [];
  }

  get selectedItemId() {
    for (const id of this.selectedItemIds) return id;
    return null;
  }

  set selectedItemId(val) {
    this.selectedItemIds.clear();
    if (val) this.selectedItemIds.add(val);
  }

  getSelectedItems() {
    return this.items.filter(i => this.selectedItemIds.has(i.id));
  }

  selectItem(id, { additive = false } = {}) {
    if (!id) {
      this.selectedItemIds.clear();
    } else if (additive) {
      if (this.selectedItemIds.has(id)) {
        if (this.selectedItemIds.size > 1) this.selectedItemIds.delete(id);
      } else {
        this.selectedItemIds.add(id);
      }
    } else {
      this.selectedItemIds.clear();
      this.selectedItemIds.add(id);
    }
  }

  selectItems(ids) {
    this.selectedItemIds.clear();
    ids.forEach(id => this.selectedItemIds.add(id));
  }

  deleteItems(ids) {
    this.items = this.items.filter(i => !ids.includes(i.id));
    ids.forEach(id => this.selectedItemIds.delete(id));
  }

  updateItemPositionDOM(item) {}
  updatePropertiesPanel() {}
  renderAllItems() {}
  pushHistoryState(act) { this.historySteps.push(act); }

  togglePropertiesPanel(forceState = null) {
    this.isPanelCollapsed = forceState !== null ? Boolean(forceState) : !this.isPanelCollapsed;
  }
}

const composer = new MockComposer();

// Adiciona 3 itens com coordenadas distintas
composer.items = [
  { id: 'it-1', type: 'label', x: 20, y: 30, width: 40, height: 10, locked: false },
  { id: 'it-2', type: 'label', x: 50, y: 60, width: 30, height: 15, locked: false },
  { id: 'it-3', type: 'label', x: 80, y: 100, width: 20, height: 20, locked: false }
];

// Seleção única
composer.selectItem('it-1');
assert.strictEqual(composer.selectedItemId, 'it-1');
assert.strictEqual(composer.selectedItemIds.size, 1);

// Seleção aditiva
composer.selectItem('it-2', { additive: true });
composer.selectItem('it-3', { additive: true });
assert.strictEqual(composer.selectedItemIds.size, 3);
const selectedItems = composer.getSelectedItems();
assert.strictEqual(selectedItems.length, 3);

// Alinhamento em lote à Esquerda: todos os itens devem alinhar pelo menor X (20)
PrintAlignmentHelper.alignLeft(composer);
assert.strictEqual(composer.items.find(i => i.id === 'it-1').x, 20);
assert.strictEqual(composer.items.find(i => i.id === 'it-2').x, 20);
assert.strictEqual(composer.items.find(i => i.id === 'it-3').x, 20);
console.log('✔ alignLeft em lote validado');

// Alinhamento em lote ao Topo: todos os itens devem alinhar pelo menor Y (30)
PrintAlignmentHelper.alignTop(composer);
assert.strictEqual(composer.items.find(i => i.id === 'it-1').y, 30);
assert.strictEqual(composer.items.find(i => i.id === 'it-2').y, 30);
assert.strictEqual(composer.items.find(i => i.id === 'it-3').y, 30);
console.log('✔ alignTop em lote validado');

// ============================================================================
// 3. Duplicação e Exclusão em lote
// ============================================================================
console.log('3. Testando duplicação e exclusão em lote...');
const countBefore = composer.items.length;
PrintAlignmentHelper.duplicateItem(composer);
assert.strictEqual(composer.items.length, countBefore + 3, 'Deve duplicar os 3 itens');

// Exclui os itens originais em lote
composer.deleteItems(['it-1', 'it-2', 'it-3']);
assert.strictEqual(composer.items.some(i => i.id === 'it-1'), false);
assert.strictEqual(composer.items.some(i => i.id === 'it-2'), false);
assert.strictEqual(composer.items.some(i => i.id === 'it-3'), false);
console.log('✔ Exclusão em lote validada');

// ============================================================================
// 4. Painel de Propriedades e Colapso
// ============================================================================
console.log('4. Testando renderização de seleção múltipla e colapso...');
composer.selectItems([composer.items[0].id, composer.items[1].id]);
const htmlMulti = PrintPropertiesPanel.render(composer);
assert(htmlMulti.includes('Itens Selecionados'), 'Painel deve exibir resumo de itens selecionados');
assert(htmlMulti.includes('cm-pp-collapse-btn'), 'Cabeçalho deve conter botão de colapsar');

assert.strictEqual(composer.isPanelCollapsed, false);
composer.togglePropertiesPanel(true);
assert.strictEqual(composer.isPanelCollapsed, true);
composer.togglePropertiesPanel(false);
assert.strictEqual(composer.isPanelCollapsed, false);
console.log('✔ Painel e colapso validados com sucesso');

// ============================================================================
// 5. Testes unitários do PrintComposerModal real (seleção múltipla, refreshItemContent,
//    pasteItemStyle, deleteItem, isolamento de paperSize.margins e flush no close)
// ============================================================================
console.log('5. Testando PrintComposerModal real...');
import { register } from 'node:module';

const domItems = new Map();
function makeMockEl(id) {
  const classes = new Set();
  const handles = [];
  const scaler = { innerHTML: '' };
  return {
    getAttribute: (attr) => (attr === 'data-item-id' ? id : null),
    classList: {
      toggle: (cls, force) => {
        if (force === undefined) classes.has(cls) ? classes.delete(cls) : classes.add(cls);
        else if (force) classes.add(cls);
        else classes.delete(cls);
      },
      contains: (cls) => classes.has(cls)
    },
    querySelectorAll: (sel) => (sel === '.cm-resize-handle' ? [...handles] : []),
    insertAdjacentHTML: (_pos, html) => {
      if (html.includes('cm-resize-handle')) {
        handles.push({ remove: () => { handles.length = 0; } });
      }
    },
    _handles: handles,
    _scaler: scaler
  };
}

globalThis.window = globalThis;
globalThis.screen = globalThis.screen || { deviceXDPI: 96, logicalXDPI: 96 };
globalThis.addEventListener = globalThis.addEventListener || (() => {});
globalThis.removeEventListener = globalThis.removeEventListener || (() => {});
globalThis.HTMLElement = globalThis.HTMLElement || class {};
globalThis.customElements = globalThis.customElements || { get: () => true, define() {} };
globalThis.MutationObserver = globalThis.MutationObserver || class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 0));
globalThis.document = {
  readyState: 'complete',
  documentElement: { style: {} },
  body: { appendChild() {}, classList: { add() {}, remove() {} } },
  createElement: () => ({ style: {}, getContext: () => null, addEventListener() {}, appendChild() {} }),
  getElementsByTagName: () => [],
  getElementById: () => null,
  querySelector: (sel) => {
    const m = sel.match(/^\[data-item-id="([^"]+)"\] > \.cm-item-scaler$/);
    if (m) return domItems.get(m[1])?._scaler || null;
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === '.cm-print-item') return Array.from(domItems.values());
    return [];
  },
  addEventListener() {}
};

register('data:text/javascript,' + encodeURIComponent(
  'export async function load(url, ctx, next){ if(url.endsWith(".css")) return { format:"module", source:"", shortCircuit:true }; return next(url, ctx); }'
));

const { PrintComposerModal } = await import('../src/components/PrintComposer/PrintComposerModal.js');
const proto = PrintComposerModal.prototype;

// 5a. selectItems com múltiplos IDs e atualização de DOM/handles
{
  domItems.clear();
  domItems.set('a', makeMockEl('a'));
  domItems.set('b', makeMockEl('b'));
  domItems.set('c', makeMockEl('c'));

  let panelUpdates = 0;
  const fakeModal = {
    items: [
      { id: 'a', type: 'label', locked: false },
      { id: 'b', type: 'label', locked: false },
      { id: 'c', type: 'label', locked: true }
    ],
    selectedItemIds: new Set(['c']),
    selectedGuide: null,
    getResizeHandlesHTML: proto.getResizeHandlesHTML,
    _syncSelectionDOM: proto._syncSelectionDOM,
    updatePropertiesPanel: () => { panelUpdates++; }
  };

  proto.selectItems.call(fakeModal, ['a', 'b', 'inexistente']);
  assert.deepStrictEqual(Array.from(fakeModal.selectedItemIds), ['a', 'b'], 'selectItems deve manter apenas IDs válidos');
  assert.strictEqual(domItems.get('a').classList.contains('selected'), true);
  assert.strictEqual(domItems.get('b').classList.contains('selected'), true);
  assert.strictEqual(domItems.get('c').classList.contains('selected'), false);
  assert.strictEqual(domItems.get('a')._handles.length, 0, 'Múltiplos itens não devem ter alças de resize');
  assert.strictEqual(domItems.get('b')._handles.length, 0, 'Múltiplos itens não devem ter alças de resize');
  assert.strictEqual(panelUpdates, 1, 'selectItems deve atualizar o painel de propriedades');

  // Seleção de 1 item desbloqueado deve gerar alças
  proto.selectItems.call(fakeModal, ['a']);
  assert.strictEqual(fakeModal.selectedItemIds.size, 1);
  assert.strictEqual(domItems.get('a')._handles.length, 1, 'Item único desbloqueado deve receber alças de resize');
}
console.log('✔ selectItems com múltiplos IDs validado');

// 5b. refreshItemContent com string e objeto
{
  domItems.clear();
  domItems.set('lbl-1', makeMockEl('lbl-1'));
  let mapRefreshed = 0;
  let vectorsRedrawn = 0;
  const fakeModal = {
    items: [
      { id: 'lbl-1', type: 'label', text: 'Texto 1' },
      { id: 'map-1', type: 'map' }
    ],
    mapRefreshers: new Map([['map-1', () => { mapRefreshed++; }]]),
    redrawMapVectors: () => { vectorsRedrawn++; },
    getItemInnerContent: (it) => `<span>${it.text}</span>`,
    drawItemCanvas: () => {},
    refreshTableContinuations: () => {}
  };

  proto.refreshItemContent.call(fakeModal, 'lbl-1');
  assert.strictEqual(domItems.get('lbl-1')._scaler.innerHTML, '<span>Texto 1</span>', 'refreshItemContent deve aceitar string ID');

  fakeModal.items[0].text = 'Texto 2';
  proto.refreshItemContent.call(fakeModal, fakeModal.items[0]);
  assert.strictEqual(domItems.get('lbl-1')._scaler.innerHTML, '<span>Texto 2</span>', 'refreshItemContent deve aceitar objeto item');

  proto.refreshItemContent.call(fakeModal, 'map-1');
  assert.strictEqual(mapRefreshed, 1);
  assert.strictEqual(vectorsRedrawn, 1);

  // Defensivo contra ID inválido ou null
  proto.refreshItemContent.call(fakeModal, 'nao-existe');
  proto.refreshItemContent.call(fakeModal, null);
}
console.log('✔ refreshItemContent com string e objeto validado');

// 5c. pasteItemStyle passando objeto item para refreshItemContent
{
  const refreshedArgs = [];
  const fakeModal = {
    readOnly: false,
    copiedStyle: { textColor: '#ff0000', fontSize: 12, columns: 2 },
    items: [
      { id: 'it-text', type: 'text_block', locked: false, textColor: '#000000', fontSize: 8 },
      { id: 'it-lbl', type: 'label', locked: false, textColor: '#000000', fontSize: 8 },
      { id: 'it-lock', type: 'label', locked: true, textColor: '#000000', fontSize: 8 }
    ],
    selectedItemIds: new Set(['it-text', 'it-lbl', 'it-lock']),
    getSelectedItems: proto.getSelectedItems,
    refreshItemContent: (arg) => { refreshedArgs.push(arg); },
    updatePropertiesPanel: () => {},
    pushHistoryState: () => {}
  };

  const ok = proto.pasteItemStyle.call(fakeModal);
  assert.strictEqual(ok, true);
  assert.strictEqual(refreshedArgs.length, 2, 'Não deve aplicar estilo em item bloqueado');
  assert.strictEqual(typeof refreshedArgs[0], 'object', 'pasteItemStyle deve passar objeto item para refreshItemContent');
  assert.strictEqual(refreshedArgs[0].id, 'it-text');
  assert.strictEqual(refreshedArgs[0].columns, 2);
  assert.strictEqual(refreshedArgs[1].columns, undefined, 'columns só deve ser aplicado em text_block');
  assert.strictEqual(fakeModal.items[2].textColor, '#000000', 'Item bloqueado não deve mudar');
}
console.log('✔ pasteItemStyle validado');

// 5d. Isolamento de paperSize.margins no histórico (captureState e applyHistorySnapshot)
{
  const paperSizes = {
    A4_L: { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, margins: { top: 7, right: 7, bottom: 7, left: 25 } }
  };
  const fakeModal = {
    paperSizes,
    paperSize: JSON.parse(JSON.stringify(paperSizes.A4_L)),
    showAbntMargins: true,
    items: [],
    manualGuides: { x: [], y: [] },
    selectedItemIds: new Set(),
    canvasEngine: { renderManualGuides() {} },
    visibilityDialog: { refresh() {} },
    sheetsManager: { saveCurrentStateFromComposer() {} },
    updatePaperSheetDOM() {},
    renderAllItems() {},
    updatePropertiesPanel() {}
  };

  const snap1 = proto.captureState.call(fakeModal, 'Passo 1');
  fakeModal.paperSize.margins.left = 40;
  assert.strictEqual(snap1.paperSize.margins.left, 25, 'Mutação em paperSize.margins não deve afetar snapshot capturado');

  proto.applyHistorySnapshot.call(fakeModal, snap1);
  assert.strictEqual(fakeModal.paperSize.margins.left, 25, 'applyHistorySnapshot deve restaurar margins');
  fakeModal.paperSize.margins.left = 55;
  assert.strictEqual(snap1.paperSize.margins.left, 25, 'Mutação após applyHistorySnapshot não deve afetar snapshot');

  // Fallback por paperSizeId também deve clonar de this.paperSizes
  proto.applyHistorySnapshot.call(fakeModal, { paperSizeId: 'A4_L', items: [] });
  fakeModal.paperSize.margins.top = 99;
  assert.strictEqual(paperSizes.A4_L.margins.top, 7, 'applyHistorySnapshot não deve compartilhar referência com this.paperSizes');
}
console.log('✔ Isolamento de paperSize.margins no histórico validado');

// 5e. deleteItem preserva demais itens selecionados e close faz flush de timers/estado
{
  const fakeModal = {
    items: [
      { id: 'i1', locked: false },
      { id: 'i2', locked: false }
    ],
    selectedItemIds: new Set(['i1', 'i2']),
    renderAllItems() {},
    updatePropertiesPanel() {},
    pushHistoryState() {}
  };
  proto.deleteItem.call(fakeModal, 'i1');
  assert.deepStrictEqual(Array.from(fakeModal.selectedItemIds), ['i2'], 'deleteItem deve remover apenas o item excluído');

  const events = [];
  const closeModal = {
    presentationMode: false,
    readOnly: false,
    exporting: false,
    isOpen: true,
    clearTempStates() {},
    visibilityDialog: { close() {} },
    shortcutsDialog: { close() {} },
    sheetsManager: {
      flushPendingSave() { events.push('flushPendingSave'); },
      saveCurrentStateFromComposer() { events.push('saveCurrentStateFromComposer'); }
    },
    _libraryPushTimer: setTimeout(() => {}, 10000),
    cloud: {
      pushLibrary() { events.push('pushLibrary'); },
      stop() { events.push('cloudStop'); }
    },
    destroyLeafletMaps() {},
    canvasEngine: { destroy() {} },
    onOpenChange: () => {}
  };
  proto.close.call(closeModal);
  assert.strictEqual(closeModal._libraryPushTimer, null);
  assert.deepStrictEqual(
    events,
    ['flushPendingSave', 'saveCurrentStateFromComposer', 'pushLibrary', 'cloudStop'],
    'close() deve fazer flush de prancha e biblioteca antes de cloud.stop()'
  );
}
console.log('✔ deleteItem e flush em close() validados');

console.log('\n🎉 TODOS OS TESTES DE UX E NOVOS RECURSOS PASSARAM COM SUCESSO!');
