/* Harness local da prancha: monta o PrintComposerModal real, sem login nem nuvem,
   e expõe `window.__prancha` para o servidor MCP dirigir. Não faz parte do build do app. */
import '@thibezer/ui-components-kit';
import { PrintComposerModal } from '/src/components/PrintComposer/PrintComposerModal.js';
import { PrintExporter } from '/src/components/PrintComposer/PrintExporter.js';
import { PrintItemsManager } from '/src/components/PrintComposer/PrintItemsManager.js';

const AMOSTRA = {
  projectName: 'Projeto de Amostra',
  layers: [
    { id: 'lotes', name: 'Lotes', color: '#2e7d32', visible: true },
    { id: 'vias', name: 'Vias', color: '#555555', visible: true }
  ],
  features: [
    { id: 'l1', layerId: 'lotes', type: 'Polygon', name: 'Lote 1', coordinates: [[-15.7801, -47.9302], [-15.7801, -47.9292], [-15.7809, -47.9292], [-15.7809, -47.9302]], properties: {} },
    { id: 'l2', layerId: 'lotes', type: 'Polygon', name: 'Lote 2', coordinates: [[-15.7801, -47.9290], [-15.7801, -47.9280], [-15.7809, -47.9280], [-15.7809, -47.9290]], properties: {} },
    { id: 'v1', layerId: 'vias', type: 'LineString', name: 'Rua A', coordinates: [[-15.7811, -47.9305], [-15.7811, -47.9278]], properties: {} }
  ]
};

let composer = null;

function limpar(o) { return JSON.parse(JSON.stringify(o)); }
const resumoItem = (i) => ({
  id: i.id, type: i.type, name: i.name, x: i.x, y: i.y, width: i.width, height: i.height,
  rotation: i.rotation || 0, locked: !!i.locked, hidden: i.hidden === true || i.visible === false
});

function exigir() {
  if (!composer) throw new Error('Prancha não aberta. Use prancha_abrir primeiro.');
  return composer;
}

function estado() {
  const c = exigir();
  const sheet = c.sheetsManager.getCurrentSheet?.();
  return {
    projeto: c.projectName,
    papel: { id: c.paperSize.id, nome: c.paperSize.name, largura: c.paperSize.width, altura: c.paperSize.height },
    margensAbnt: c.showAbntMargins,
    pranchas: (c.sheetsManager.sheets || []).map(s => ({ id: s.id, nome: s.name, ativa: s.id === c.sheetsManager.activeSheetId })),
    pranchaAtiva: sheet ? { id: sheet.id, nome: sheet.name } : null,
    selecionados: [...c.selectedItemIds],
    itens: c.items.map(resumoItem),
    guias: c.manualGuides,
    historico: { podeDesfazer: c.history?.canUndo?.() ?? null, podeRefazer: c.history?.canRedo?.() ?? null }
  };
}

function refrescar(c) {
  c.updatePaperSheetDOM();
  c.renderAllItems();
  c.updatePropertiesPanel();
}

window.__prancha = {
  async abrir({ projeto, basemap = 'none', projectId = 'mcp_harness', limparStorage = true } = {}) {
    const dados = projeto || AMOSTRA;
    try { if (limparStorage) localStorage.clear(); } catch { /* sem storage */ }
    document.getElementById('print-composer-mount').innerHTML = '';
    composer = new PrintComposerModal({
      projectName: dados.projectName || dados.name || 'Projeto',
      layers: dados.layers || [], features: dados.features || [],
      currentBasemap: basemap, projectId, canWrite: () => true
    });
    composer.render(document.getElementById('print-composer-mount'));
    composer.open(composer.projectName, composer.layers, composer.features, basemap, projectId);
    await composer.waitForMapsReady();
    return estado();
  },
  estado,
  catalogoPapeis: () => Object.keys(exigir().paperSizes),

  atualizarItem(id, props) {
    const c = exigir();
    const it = c.items.find(i => i.id === id);
    if (!it) throw new Error(`Item não encontrado: ${id}`);
    const { id: _id, type: _type, ...resto } = limpar(props);
    if (_id !== undefined || _type !== undefined) throw new Error('As propriedades "id" e "type" não podem ser alteradas.');
    Object.assign(it, resto);
    PrintItemsManager.clampItemToPaper?.(it, c.paperSize);
    refrescar(c);
    c.pushHistoryState('Edição via MCP');
    return resumoItem(it);
  },
  inserirItem(type, rect, props) {
    const c = exigir();
    const it = c.insertItem(type, rect || null);
    if (!it) throw new Error(`Tipo de item inválido ou prancha somente leitura: ${type}`);
    if (props) {
      const { id: _id, type: _type, ...resto } = limpar(props);
      Object.assign(it, resto);
      PrintItemsManager.clampItemToPaper?.(it, c.paperSize);
      refrescar(c);
      c.pushHistoryState('Edição via MCP');
    }
    return resumoItem(it);
  },
  removerItem(id) {
    const c = exigir();
    const it = c.items.find(i => i.id === id);
    if (!it) throw new Error(`Item não encontrado: ${id}`);
    if (it.locked) throw new Error(`Item bloqueado: ${id}. Desbloqueie antes (prancha_item_atualizar locked=false).`);
    if (!c.deleteItem(id)) throw new Error(`Não foi possível remover ${id} (prancha somente leitura?).`);
    return { removido: id, itensRestantes: c.items.length };
  },
  detalheItem(id) {
    const it = exigir().items.find(i => i.id === id);
    if (!it) throw new Error(`Item não encontrado: ${id}`);
    return limpar(it);
  },
  selecionar(ids) { exigir().selectItems(ids || []); return [...exigir().selectedItemIds]; },
  papel(id) { exigir().setPaperSize(id); return estado().papel; },
  margensAbnt(on) { const c = exigir(); c.showAbntMargins = !!on; refrescar(c); return c.showAbntMargins; },
  desfazer() { exigir().undo(); return estado(); },
  refazer() { exigir().redo(); return estado(); },
  alinhar(acao, ids) {
    const c = exigir();
    const anterior = [...c.selectedItemIds];
    if (ids) {
      const falta = ids.filter(i => !c.items.some(it => it.id === i));
      if (falta.length) throw new Error(`Itens não encontrados: ${falta.join(', ')}`);
      c.selectItems(ids);
    }
    const alvo = c.items.filter(i => c.selectedItemIds.has(i.id) && !i.locked).length;
    if (!alvo) throw new Error('Nenhum item desbloqueado para alinhar (selecione ou passe ids).');
    if (acao.startsWith('distribuir') && alvo < 3) throw new Error('Distribuir exige 3 ou mais itens desbloqueados.');
    const fn = { esquerda: 'alignLeft', centroH: 'alignCenterH', direita: 'alignRight', topo: 'alignTop', centroV: 'alignCenterV', base: 'alignBottom', distribuirH: 'distributeH', distribuirV: 'distributeV' }[acao];
    if (!fn) throw new Error(`Alinhamento desconhecido: ${acao}`);
    c[fn]();
    if (ids) c.selectItems(anterior);
    return estado().itens;
  },
  pranchas(acao, arg) {
    const m = exigir().sheetsManager;
    if (acao === 'criar') m.createSheet(arg?.nome || 'Nova prancha', arg?.papel || 'A4_L', arg?.modelo || 'abnt');
    else if (acao === 'trocar') m.switchToSheet(arg.id);
    else if (acao === 'duplicar') m.duplicateCurrentSheet();
    else if (acao === 'excluir') m.deleteSheet(arg.id);
    else if (acao !== 'listar') throw new Error(`Ação desconhecida: ${acao}`);
    return estado();
  },
  exportarFolha() {
    const d = exigir().sheetsManager.exportCurrentSheet();
    if (!d) throw new Error('Nenhuma prancha ativa.');
    return d;
  },
  importarFolha(dados) {
    const sh = exigir().sheetsManager.importSheet(dados);
    return { id: sh.id, nome: sh.name, itens: sh.items.length };
  },
  async aguardarMapas() { await exigir().waitForMapsReady(); return true; },

  /** Renderização de exportação (mesmo caminho do PNG/PDF do app), devolvida em data URL */
  async renderizarPng(dpi = 100) {
    const { canvas, usedFallback } = await PrintExporter.renderSheetWithFallback(exigir(), dpi);
    return { dataUrl: canvas.toDataURL('image/png'), largura: canvas.width, altura: canvas.height, usouFallback: usedFallback };
  },
  async exportarPdf(dpi = 150) {
    const { jsPDF } = await import('jspdf');
    const c = exigir();
    const pdf = new jsPDF({ orientation: c.paperSize.width > c.paperSize.height ? 'landscape' : 'portrait', unit: 'mm', format: [c.paperSize.width, c.paperSize.height], compress: true });
    const { usedFallback } = await PrintExporter.renderSheetToPdfPage(pdf, c, dpi);
    return { base64: pdf.output('datauristring').split(',')[1], usouFallback: usedFallback };
  }
};

window.__pranchaPronto = true;
