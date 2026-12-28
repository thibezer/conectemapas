/* ==========================================================================
   ConecteMapas - PrintComposerModal (QGIS Print Layout Composer)
   Responsabilidade Única: Orquestrador principal do Compositor de Impressão,
   gestão de estado de prancha, sincronização Leaflet, alternância de modos
   (Layout vs Content Pan) e disparo de exportação técnica.
   ========================================================================== */

import './PrintComposer.css';
import './PrintPropertiesPanel.css';
import L from 'leaflet';
import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintFonts } from './PrintFonts.js';
import { PrintDrawing } from './PrintDrawing.js';
import { PrintDrawingEditor } from './PrintDrawingEditor.js';
import { PrintCanvasEngine } from './PrintCanvasEngine.js';
import { PrintPropertiesPanel } from './PrintPropertiesPanel.js';
import { PrintSheetsManager } from './PrintSheetsManager.js';
import { PrintAlignmentHelper } from './PrintAlignmentHelper.js';
import { PrintToolbar } from './PrintToolbar.js';
import { PrintHistory } from './PrintHistory.js';
import { UIToast, solicitarTexto, confirmarAcao } from '@thibezer/ui-components-kit';
import { BasemapCatalog } from '../../services/BasemapCatalog.js';
import { PrintViewResolver } from './PrintViewResolver.js';
import { PrintMapRenderer } from './PrintMapRenderer.js';
import { PrintVectorLayer } from './PrintVectorLayer.js';
import { PrintLegendRenderer } from './PrintLegendRenderer.js';
import { PrintTitleBlockRenderer } from './PrintTitleBlockRenderer.js';
import { PrintVisibilityDialog } from './PrintVisibilityDialog.js';
import { PrintCloudSync } from './PrintCloudSync.js';
import { PrintViewTemplates } from './PrintViewTemplates.js';
import { PrintViewEdits } from './PrintViewEdits.js';
import { ppIcon } from './PrintIcons.js';
import { PrintSideToolbox } from './PrintSideToolbox.js';
import { PrintStatusBar } from './PrintStatusBar.js';
import { PrintAtlasEngine } from './PrintAtlasEngine.js';
import { PrintAtlasBar } from './PrintAtlasBar.js';
import { PrintShortcutsDialog } from './PrintShortcutsDialog.js';
import { PrintShortcuts } from './PrintShortcuts.js';
import { PrintExportDialog } from './PrintExportDialog.js';
import './PrintVisibilityDialog.css';
import './PrintShortcutsDialog.css';
import './PrintExportDialog.css';

export class PrintComposerModal {
  constructor(options = {}) {
    this.projectName = options.projectName || 'Levantamento Cartográfico';
    this.layers = options.layers || [];
    this.features = options.features || [];
    this.currentBasemap = options.currentBasemap || 'satelite';
    // Nuvem das pranchas (injetada pelo app; ausente nos testes e sem conexão configurada)
    this.createCloudStore = options.createCloudStore || null;
    this.canWriteProject = options.canWrite || (() => true);
    this.clientId = options.clientId || '';
    this.cloud = null;
    this.readOnly = false;
    // Modo "só pranchas" (link de apresentação): sem edição, sem trava e sem sair para o sistema
    this.presentationMode = false;
    this.container = null;
    this.isOpen = false;
    this.onOpenChange = options.onOpenChange || null;

    // Modos de Interação: 'layout' (mover caixas na folha) | 'content_pan' (navegar dentro do mapa)
    this.interactionMode = 'layout';
    this.showAbntMargins = true;
    this.panelSections = {}; // Seções do painel lateral abertas/fechadas pelo usuário, por nome

    this.paperSizes = {
      A4_L: { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, marginL: 25, marginO: 7 },
      A4_P: { id: 'A4_P', name: 'A4 Retrato', width: 210, height: 297, marginL: 25, marginO: 7 },
      A3_L: { id: 'A3_L', name: 'A3 Paisagem', width: 420, height: 297, marginL: 25, marginO: 10 },
      A3_P: { id: 'A3_P', name: 'A3 Retrato', width: 297, height: 420, marginL: 25, marginO: 10 },
      A2_L: { id: 'A2_L', name: 'A2 Paisagem', width: 594, height: 420, marginL: 25, marginO: 10 },
      A2_P: { id: 'A2_P', name: 'A2 Retrato', width: 420, height: 594, marginL: 25, marginO: 10 },
      A1_L: { id: 'A1_L', name: 'A1 Paisagem', width: 841, height: 594, marginL: 25, marginO: 10 },
      A1_P: { id: 'A1_P', name: 'A1 Retrato', width: 594, height: 841, marginL: 25, marginO: 10 },
      A0_L: { id: 'A0_L', name: 'A0 Paisagem', width: 1189, height: 841, marginL: 25, marginO: 10 },
      A0_P: { id: 'A0_P', name: 'A0 Retrato', width: 841, height: 1189, marginL: 25, marginO: 10 }
    };
    this.paperSize = this.paperSizes.A4_L;
    this.guideGeneratorConfig = { rows: 0, rowGutter: 5, cols: 0, colGutter: 5, fitTo: 'margins', mode: 'grid', replace: true };
    this.exportDpi = 300;

    this.projectId = options.projectId || 'projeto_padrao';
    this.sheetsManager = new PrintSheetsManager(this);
    this.history = new PrintHistory();

    this.items = PrintItemsManager.createDefaultItems(this.projectName, this.paperSize);
    this.selectedItemIds = new Set(['item-map-main']);
    this.isPanelCollapsed = false;
    this.leafletMaps = new Map(); // Sub-instâncias do Leaflet nos itens
    this.mapRefreshers = new Map(); // Atualização de grade/escala de cada mapa, sem recriá-lo
    this.mapTimers = new Set(); // Timeouts dos mapas montados, cancelados ao destruí-los
    this.insetExtentLayer = null; // Retângulo no Inset Map
    this.vectorLayers = new Map(); // Camada vetorial (canvas) de cada mapa
    this.resolveCache = new Map(); // Filtros casados por mapa, refeitos só quando a vista ou as feições mudam
    this.library = { filters: [], viewTemplates: [] }; // Filtros e modelos de vista do projeto
    this.manualGuides = { x: [], y: [] }; // Guias manuais puxadas da régua (mm)
    this.selectedGuide = null; // { axis: 'x'|'y', val } da guia selecionada (propriedades no painel do item)
    this.guidesLocked = false; // Guias travadas: não movem, não excluem nem são criadas
    this.tempViews = new Map(); // Isolar/ocultar temporário por mapa (só na tela)
    this.revealHidden = new Set(); // Mapas com "Revelar ocultos" ligado
    this._pick = null; // Escolha de feição no mapa em andamento
    this.clipboardItems = []; // Itens copiados na prancha (Ctrl+C / Ctrl+V)
    this.copiedStyle = null; // Estilo copiado de um objeto para colar em outros
    this.canvasEngine = new PrintCanvasEngine(this);
    this.visibilityDialog = new PrintVisibilityDialog(this);
    this.shortcutsDialog = new PrintShortcutsDialog(this);
    this.exportDialog = new PrintExportDialog(this);
    this.atlas = new PrintAtlasEngine(this);

    // Ao recarregar/sair da página com o compositor aberto, grava a edição que ainda aguarda o salvamento automático
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        this.sheetsManager.flushPendingSave();
        if (this.isOpen) {
          if (this._libraryPushTimer) {
            clearTimeout(this._libraryPushTimer);
            this._libraryPushTimer = null;
            this.cloud?.pushLibrary();
          }
          this.cloud?.stop({ keepalive: true });
        }
      });
    }
  }

  get selectedItemId() {
    for (const id of (this.selectedItemIds || [])) return id;
    return null;
  }

  set selectedItemId(val) {
    if (!this.selectedItemIds) this.selectedItemIds = new Set();
    this.selectedItemIds.clear();
    if (val) this.selectedItemIds.add(val);
  }

  getSelectedItems() {
    return this.items.filter(i => this.selectedItemIds.has(i.id));
  }

  togglePropertiesPanel(forceState = null) {
    const mount = document.getElementById('cm-print-props-panel-mount');
    const expandBtn = document.getElementById('btn-expand-props-panel');
    if (!mount) return;

    this.isPanelCollapsed = forceState !== null ? Boolean(forceState) : !this.isPanelCollapsed;
    mount.classList.toggle('is-collapsed', this.isPanelCollapsed);
    if (expandBtn) expandBtn.classList.toggle('hidden', !this.isPanelCollapsed);

    requestAnimationFrame(() => {
      this.canvasEngine.renderRulers();
    });
  }


  /** Salvamento automático da prancha ativa após qualquer edição */
  markDirty() {
    // Montando outra prancha só para exportar: nada pode ser gravado na prancha ativa
    if (this.exporting) return;
    this.sheetsManager.scheduleSave();
  }

  captureState(actionName) {
    return {
      paperSizeId: this.paperSize.id,
      paperSize: JSON.parse(JSON.stringify(this.paperSize)),
      showAbntMargins: this.showAbntMargins,
      items: JSON.parse(JSON.stringify(this.items || [])),
      manualGuides: JSON.parse(JSON.stringify(this.manualGuides || { x: [], y: [] })),
      action: actionName
    };
  }

  /** Recomeça o histórico a partir do estado atual (abertura ou troca de prancha) */
  resetHistory() {
    this.history.reset(this.captureState('Abertura da Prancha'));
  }

  /**
   * Registra o estado DEPOIS da ação (chamar sempre após a mudança).
   * `coalesceKey` junta edições em rajada no mesmo campo num único passo.
   */
  pushHistoryState(actionName = 'Alteração', { coalesceKey = null } = {}) {
    this.history.push(this.captureState(actionName), { coalesceKey });
    this.markDirty();
  }

  undo() {
    if (this.readOnly) return;
    const step = this.history.undo();
    if (!step) return;
    this.applyHistorySnapshot(step.state);
    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Desfeito',
      mensagem: `Desfez: ${step.action || 'Ação'}`,
      duracao: 1500
    });
  }

  redo() {
    if (this.readOnly) return;
    const step = this.history.redo();
    if (!step) return;
    this.applyHistorySnapshot(step.state);
    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Refeito',
      mensagem: `Refez: ${step.action || 'Ação'}`,
      duracao: 1500
    });
  }

  applyHistorySnapshot(state) {
    if (!state) return;
    this._isRestoringHistory = true;
    try {
      if (state.paperSize?.width) {
        this.paperSize = JSON.parse(JSON.stringify(state.paperSize));
      } else if (state.paperSizeId && this.paperSizes[state.paperSizeId]) {
        this.paperSize = JSON.parse(JSON.stringify(this.paperSizes[state.paperSizeId]));
      }
      this.showAbntMargins = state.showAbntMargins !== false;
      this.items = PrintDrawing.cloneItems(state.items);
      if (state.manualGuides) {
        this.manualGuides = JSON.parse(JSON.stringify(state.manualGuides));
      }
      this.selectedGuide = null;
      this.canvasEngine?.renderManualGuides();
      if (this.selectedItemId && !this.items.some(i => i.id === this.selectedItemId)) this.selectedItemId = null;
      this.updatePaperSheetDOM();
      this.renderAllItems();
      this.updatePropertiesPanel();
      this.visibilityDialog.refresh();
      this.sheetsManager.saveCurrentStateFromComposer();
    } finally {
      this._isRestoringHistory = false;
    }
  }

  /**
   * Altera a vista de um mapa (camadas, rótulos, filtros, feições): um passo no histórico.
   * A 1ª edição de um mapa que espelhava o mapa principal o torna independente.
   * Mapa bloqueado não muda de vista.
   */
  updateMapView(itemId, mutate, actionName = 'Vista do mapa', { coalesceKey = null } = {}) {
    const item = this.items.find(i => i.id === itemId && i.type === 'map');
    if (!item || item.locked || this.readOnly) return false;
    // Só a 1ª edição de um mapa que espelha o projeto desvincula: guarda o estado para desfazer se a edição não valer
    const wasFollowing = !item.viewConfig || item.viewConfig.followProject === true;
    const before = wasFollowing && item.viewConfig ? JSON.stringify(item.viewConfig) : null;
    PrintViewResolver.detachFromProject(item, this.layers, this.features);
    const view = PrintViewResolver.ensureView(item);
    if (mutate(view, item) === false) {
      if (wasFollowing) {
        if (before) item.viewConfig = JSON.parse(before);
        else delete item.viewConfig;
      }
      return false;
    }
    this.resolveCache.delete(item.id);
    this.redrawMapVectors(item.id);
    this.refreshLegends();
    this.refreshBasemaps();
    this.pushHistoryState(actionName, { coalesceKey });
    if (this.selectedItemId === item.id) this.updatePropertiesPanel();
    return true;
  }

  /** Abre a janela Visibilidade/Gráficos (V V) do mapa selecionado ou do primeiro mapa */
  /** Janela onde o usuário troca os atalhos do layout */
  openShortcutsDialog() {
    return this.shortcutsDialog.open();
  }

  openExportDialog(opts = {}) {
    return this.exportDialog.open(opts);
  }

  openVisibilityDialog(itemId = null) {
    return this.visibilityDialog.open(itemId);
  }

  alignLeft() { PrintAlignmentHelper.alignLeft(this); }
  alignCenterH() { PrintAlignmentHelper.alignCenterH(this); }
  alignRight() { PrintAlignmentHelper.alignRight(this); }
  alignTop() { PrintAlignmentHelper.alignTop(this); }
  alignCenterV() { PrintAlignmentHelper.alignCenterV(this); }
  alignBottom() { PrintAlignmentHelper.alignBottom(this); }
  distributeH() { PrintAlignmentHelper.distributeH(this); }
  distributeV() { PrintAlignmentHelper.distributeV(this); }
  bringToFront() { PrintAlignmentHelper.bringToFront(this); }
  sendToBack() { PrintAlignmentHelper.sendToBack(this); }
  bringForward() { PrintAlignmentHelper.bringForward(this); }
  sendBackward() { PrintAlignmentHelper.sendBackward(this); }
  duplicateSelectedItem() { PrintAlignmentHelper.duplicateItem(this); }

  render(container) {
    this.container = container;
    this.container.innerHTML = `
      <div id="cm-print-composer-modal" class="cm-print-modal-overlay hidden">
        ${PrintToolbar.render(this)}

        <!-- Prancha em edição por outro operador (ou acesso só de leitura) -->
        <div id="cm-print-lock-banner" class="cm-print-pan-banner cm-print-lock-banner hidden" role="status">
          <span>🔒 <span data-lock-text></span></span>
          <button type="button" class="cm-pan-banner-btn" data-lock-edit hidden>Editar</button>
        </div>

        <!-- Escolha de feição no mapa (ajuste por feição, revelar ocultos) -->
        <div id="cm-print-pick-banner" class="cm-print-pan-banner cm-print-pick-banner hidden" role="status">
          <span>🎯 <span data-pick-text></span></span>
          <button type="button" class="cm-pan-banner-btn" data-pick-cancel>Cancelar</button>
        </div>

        <!-- Faixa de Aviso Quando no Modo Navegação de Conteúdo -->
        <div id="cm-print-pan-alert-banner" class="cm-print-pan-banner hidden">
          <span>🖐️ <strong>Modo Navegação de Mapa Ativo:</strong> Arraste o mapa com o botão esquerdo para enquadrar a feição | Use o scroll para ajustar o zoom. Quando terminar, clique em <strong>Layout</strong>.</span>
          <button id="btn-dismiss-pan-banner" class="cm-pan-banner-btn">Voltar ao Layout</button>
        </div>

        <!-- Barra de Navegação do Atlas (Padrão QGIS Atlas Toolbar) -->
        ${PrintAtlasBar.render(this)}

        <!-- Área de Trabalho Principal: Toolbox Lateral + Prancheta com Réguas + Painel Lateral -->
        <div class="cm-print-main-workspace">
          ${PrintSideToolbox.render(this)}

          <div class="cm-print-rulers-wrapper" id="cm-print-rulers-mount">
            <div class="cm-print-ruler-corner">mm</div>
            <div class="cm-print-ruler-h"><canvas id="ruler-h" class="cm-print-ruler-canvas"></canvas></div>
            <div class="cm-print-ruler-v"><canvas id="ruler-v" class="cm-print-ruler-canvas"></canvas></div>

            <div class="cm-print-viewport" id="cm-print-viewport">
              <div class="cm-print-paper-sheet" id="cm-print-paper-sheet">
                <!-- Margens ABNT Normatizadas (Overlay) -->
                <div class="cm-abnt-margins-frame" id="cm-abnt-margins-frame"></div>
                <!-- Camada de Guias Manuais da Régua (Padrão QGIS / Illustrator) -->
                <div id="cm-print-manual-guides-layer" class="cm-print-manual-guides-layer" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; z-index: 85;"></div>
                <!-- Container de Itens Cartográficos -->
                <div id="cm-print-items-layer" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%;"></div>
                <!-- Canvas de Guias Automáticas Inteligentes (Smart Guides estilo Illustrator) -->
                <canvas id="cm-print-smart-guides-canvas" class="cm-print-smart-guides-canvas" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; z-index: 90;"></canvas>
              </div>
            </div>
          </div>

          <!-- Botão para reabrir painel quando colapsado -->
          <button type="button" id="btn-expand-props-panel" class="cm-pp-expand-tab hidden" ${PrintShortcuts.attrs('propertiesPanel', 'Expandir painel de propriedades')} aria-label="Expandir painel de propriedades">${ppIcon('settings')}${ppIcon('expand')}</button>

          <!-- Painel Lateral de Propriedades e Elementos -->
          <div id="cm-print-props-panel-mount">
            ${PrintPropertiesPanel.render(this)}
          </div>
        </div>

        <!-- Barra de Status do Layout (Padrão QGIS / Workstation Cartográfica) -->
        ${PrintStatusBar.render(this)}
      </div>
    `;

    this.bindEvents();
  }

  open(projectName, layers, features, basemap, projectId) {
    if (projectName) this.projectName = projectName;
    if (layers) this.layers = layers;
    if (features) this.features = features;
    if (basemap) this.currentBasemap = basemap;
    if (projectId) this.projectId = projectId;

    const modal = document.getElementById('cm-print-composer-modal');
    if (modal) modal.classList.remove('hidden');
    this.isOpen = true;
    this.onOpenChange?.(true);
    this.canvasEngine.bindKeyboardShortcuts();
    // Fontes do Google: ao chegarem, redesenha a prancha (o canvas só as usa depois de carregadas)
    PrintFonts.ensureLoaded().then(() => { if (this.isOpen) { this.renderAllItems(); this.redrawMapVectors(); } });

    // Inicializa ou carrega as pranchas do projeto
    this.library = this.sheetsManager.loadLibrary(this.projectId);
    const currentSheet = this.sheetsManager.init(this.projectId, this.projectName, this.paperSizes);
    if (currentSheet) {
      this.paperSize = currentSheet.paperSize;
      this.showAbntMargins = currentSheet.showAbntMargins !== false;
      this.items = PrintDrawing.cloneItems(currentSheet.items);
      this.manualGuides = currentSheet.manualGuides ? JSON.parse(JSON.stringify(currentSheet.manualGuides)) : { x: [], y: [] };
    }

    this.sheetsManager.renderSheetsSelectorDOM();

    // Inicializa pilha de histórico da prancha
    this.resetHistory();

    this.updatePaperSheetDOM();
    this.canvasEngine?.renderManualGuides?.();
    this.renderAllItems();
    this.updatePropertiesPanel();

    setTimeout(() => {
      this.canvasEngine.zoomFit();
      this.canvasEngine.renderRulers();
      this.updateInsetMapExtent();
    }, 100);

    // Pranchas na nuvem: carrega, pega a trava da prancha aberta e acompanha as mudanças
    this.cloud?.stop();
    const store = this.createCloudStore ? this.createCloudStore(this.projectId) : null;
    this.cloud = new PrintCloudSync(this, store, { canWrite: () => !this.presentationMode && this.canWriteProject(this.projectId), clientId: this.clientId });
    this.setReadOnly(false);
    this.cloud.start();
  }

  /**
   * Monta uma prancha na tela só para exportar: mapas com o enquadramento, a escala e a
   * vista dela (o PDF é tirado dos mapas montados). Use com `exporting = true`.
   */
  async mountSheetForExport(sheet) {
    this.paperSize = sheet.paperSize;
    this.showAbntMargins = sheet.showAbntMargins !== false;
    this.items = PrintDrawing.cloneItems(sheet.items);
    this.manualGuides = sheet.manualGuides ? JSON.parse(JSON.stringify(sheet.manualGuides)) : { x: [], y: [] };
    this.updatePaperSheetDOM();
    this.canvasEngine?.renderManualGuides?.();
    this.renderAllItems();
    await this.waitForMapsReady();
  }

  /** Espera os tiles dos mapas da prancha carregarem (com limite) e o primeiro desenho */
  async waitForMapsReady(timeoutMs = 8000) {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await wait(250); // grade, escala e retângulo do mapa de localização (timer de 150 ms)
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      let loading = false;
      this.leafletMaps.forEach(map => map.eachLayer(l => { if (typeof l.isLoading === 'function' && l.isLoading()) loading = true; }));
      if (!loading) break;
      await wait(150);
    }
    // Um quadro para os desenhos pendentes; com a aba em segundo plano o rAF não roda, então há um limite
    await new Promise(r => {
      const t = setTimeout(r, 100);
      requestAnimationFrame(() => { clearTimeout(t); r(); });
    });
  }

  /** Recarrega no compositor a prancha ativa (chegou da nuvem, trocou ou foi excluída) */
  loadActiveSheetIntoComposer({ keepSelection = false } = {}) {
    const sheet = this.sheetsManager.getCurrentSheet();
    if (!sheet) return;
    this.clearTempStates();
    this.paperSize = sheet.paperSize;
    this.showAbntMargins = sheet.showAbntMargins !== false;
    this.items = PrintDrawing.cloneItems(sheet.items);
    this.manualGuides = sheet.manualGuides ? JSON.parse(JSON.stringify(sheet.manualGuides)) : { x: [], y: [] };
    if (!keepSelection || !this.items.some(i => i.id === this.selectedItemId)) {
      this.selectedItemId = (this.items.find(i => i.type === 'map') || this.items[0])?.id || null;
    }
    this.resetHistory();
    this.updatePaperSheetDOM();
    this.canvasEngine?.renderManualGuides?.();
    this.renderAllItems();
    this.updatePropertiesPanel();
    this.visibilityDialog.syncToSheet({ keepItem: keepSelection });
    this.sheetsManager.renderSheetsSelectorDOM();
  }

  /**
   * Prancha só para visualização (outro operador está editando, ou o acesso é de leitura).
   * `holder` = quem edita; `free` = a trava foi liberada (oferece "Editar").
   */
  setReadOnly(flag, holder = null, { free = false } = {}) {
    this.readOnly = Boolean(flag) || this.presentationMode;
    const banner = document.getElementById('cm-print-lock-banner');
    if (banner) {
      banner.classList.toggle('hidden', !this.readOnly);
      const text = banner.querySelector('[data-lock-text]');
      const btn = banner.querySelector('[data-lock-edit]');
      if (text) {
        text.textContent = !this.canWriteProject(this.projectId)
          ? 'Seu acesso a este projeto é só de visualização.'
          : free
            ? 'A prancha foi liberada. Clique em Editar para assumir a edição.'
            : `${holder || 'Outro operador'} está editando esta prancha. Você está só visualizando.`;
      }
      if (btn) btn.hidden = !free;
    }
    const itemsLayer = document.getElementById('cm-print-items-layer');
    if (itemsLayer) itemsLayer.inert = this.readOnly;
    const guidesLayer = document.getElementById('cm-print-manual-guides-layer');
    if (guidesLayer) guidesLayer.inert = this.readOnly;
    const panel = document.getElementById('cm-print-props-panel-mount');
    if (panel) panel.inert = this.readOnly;
    document.querySelectorAll(
      '#cm-print-composer-modal [data-ptb-action^="insert"], #btn-ptb-insert, #btn-print-undo, #btn-print-redo'
    ).forEach(el => { el.disabled = this.readOnly; });
    PrintSideToolbox.setReadOnly(this.readOnly);
    if (this.readOnly) {
      this.selectItem(null);
      this.setInteractionMode('layout');
    }
    PrintStatusBar.update(this);
    this.visibilityDialog?.refresh();
  }

  /** Troca a biblioteca (filtros e modelos de vista) e redesenha o que depende dela */
  setLibrary(library, { fromCloud = false, refreshDialog = true } = {}) {
    this.library = {
      filters: Array.isArray(library?.filters) ? library.filters : [],
      viewTemplates: Array.isArray(library?.viewTemplates) ? library.viewTemplates : []
    };
    this.sheetsManager.saveLibrary(this.library);
    this.resolveCache.clear();
    this.redrawMapVectors();
    this.refreshLegends();
    this.refreshBasemaps();
    this.updatePropertiesPanel();
    if (refreshDialog) this.visibilityDialog?.refresh();
    if (!fromCloud) {
      // Edições em rajada (cor arrastada no modelo) viram um envio só
      clearTimeout(this._libraryPushTimer);
      this._libraryPushTimer = setTimeout(() => {
        this._libraryPushTimer = null;
        this.cloud?.pushLibrary();
      }, 800);
    }
  }

  /** Altera a biblioteca do projeto (não entra no histórico da prancha: vale para todas) */
  updateLibrary(mutate, { refreshDialog = true } = {}) {
    if (this.readOnly) return false;
    const next = JSON.parse(JSON.stringify(this.library || { filters: [], viewTemplates: [] }));
    if (mutate(next) === false) return false;
    this.setLibrary(next, { refreshDialog });
    return true;
  }

  /** Altera um modelo de vista do projeto (todos os mapas vinculados mudam juntos) */
  updateTemplateView(templateId, mutate) {
    if (!templateId || PrintViewTemplates.isBuiltin(templateId)) return false;
    return this.updateLibrary(lib => {
      const tpl = lib.viewTemplates.find(t => t.id === templateId);
      if (!tpl) return false;
      tpl.view = tpl.view && typeof tpl.view === 'object' ? tpl.view : {};
      const asMap = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
      ['layers', 'labels', 'layerDefaults', 'labelDefaults'].forEach(k => { tpl.view[k] = asMap(tpl.view[k]); });
      tpl.view.filters = Array.isArray(tpl.view.filters) ? tpl.view.filters : [];
      return mutate(tpl.view, tpl);
    }, { refreshDialog: false });
  }

  /** Fundo efetivo do mapa: o do modelo vinculado (se ele controla o fundo) ou o do item */
  basemapFor(item) {
    const view = PrintViewResolver.effectiveView(item, this.library);
    if (view.template?.include?.basemap) return view.basemap;
    return item.basemap || (item.type === 'inset_map' ? 'esri_light' : this.currentBasemap);
  }

  /** Reaplica o fundo dos mapas cujo fundo efetivo mudou (modelo vinculado, por exemplo) */
  refreshBasemaps() {
    this.items.forEach(item => {
      const map = this.leafletMaps.get(item.id);
      if (!map) return;
      const id = BasemapCatalog.normalize(this.basemapFor(item));
      if (map._cmBasemap !== id) this.applyBasemapToMap(map, id);
    });
  }

  /** Volta a folha ao padrão: margens ABNT, moldura e itens do layout padrão (mantém o papel; pode ser desfeito) */
  resetDefaultLayout() {
    this.paperSize = PrintItemsManager.withMargins(this.paperSize, null);
    this.showAbntMargins = true;
    this.items = PrintItemsManager.createDefaultItems(this.projectName, this.paperSize);
    this.selectedItemId = 'item-map-main';
    this.updatePaperSheetDOM();
    this.renderAllItems();
    this.updatePropertiesPanel();
    this.pushHistoryState('Layout Padrão ABNT');
    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Layout padrão aplicado',
      mensagem: 'Margens ABNT e elementos padrão. Ctrl+Z desfaz.',
      duracao: 3000
    });
  }

  /** Temporários valem só para a prancha aberta */
  clearTempStates() {
    this.cancelPick();
    if (this.atlas?.enabled) this.atlas.setEnabled(false);
    this.tempViews.clear();
    this.revealHidden.clear();
  }

  /** Liga o modo "só pranchas": a interface do sistema some e as pranchas ficam só para leitura */
  enablePresentationMode() {
    this.presentationMode = true;
    document.body.classList.add('cm-modo-pranchas');
  }

  close() {
    if (this.presentationMode) return;
    this.atlas?.cancelExport?.();
    if (this.atlas?.enabled) this.atlas.setEnabled(false);
    this.clearTempStates();
    this.visibilityDialog?.close();
    this.shortcutsDialog?.close();
    this.exportDialog?.cancel?.();
    this.exportDialog?.close?.();
    if (this.sheetsManager) {
      this.sheetsManager.flushPendingSave?.();
      if (!this.readOnly && !this.exporting) {
        this.sheetsManager.saveCurrentStateFromComposer();
      }
    }
    if (this._libraryPushTimer) {
      clearTimeout(this._libraryPushTimer);
      this._libraryPushTimer = null;
      this.cloud?.pushLibrary();
    }
    this.cloud?.stop();
    this.destroyLeafletMaps();
    if (this.canvasEngine) this.canvasEngine.destroy();
    const modal = document.getElementById('cm-print-composer-modal');
    if (modal) modal.classList.add('hidden');
    this.isOpen = false;
    this.onOpenChange?.(false);
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    PrintSideToolbox.updateActiveMode(this);
    PrintStatusBar.updateHints(this);
    const modal = document.getElementById('cm-print-composer-modal');
    modal?.classList.toggle('cm-mode-content-pan', mode === 'content_pan');
    const banner = document.getElementById('cm-print-pan-alert-banner');
    banner?.classList.toggle('hidden', mode !== 'content_pan');
    this._syncMapPanState();
  }

  _isMapPanAllowed(item) {
    if (!item || this.interactionMode !== 'content_pan') return false;
    if (item.type !== 'map' && item.type !== 'inset_map') return false;
    const hasSelectedMap = this.items.some(
      i => this.selectedItemIds?.has(i.id) && (i.type === 'map' || i.type === 'inset_map')
    );
    if (hasSelectedMap) return Boolean(this.selectedItemIds?.has(item.id));
    return item.type === 'map';
  }

  _syncMapPanState() {
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.cm-print-item').forEach(el => {
        const id = el.getAttribute('data-item-id');
        const frame = el.querySelector('.cm-item-map-frame');
        if (!frame) return;
        const item = this.items.find(i => i.id === id);
        frame.classList.toggle('pan-enabled', this._isMapPanAllowed(item));
      });
    }
    this.enableLeafletMapPan(this.interactionMode === 'content_pan');
  }

  enableLeafletMapPan(enable) {
    this.leafletMaps.forEach((map, itemId) => {
      const item = this.items.find(i => i.id === itemId);
      const shouldEnable = enable && item ? this._isMapPanAllowed(item) : false;
      if (shouldEnable) {
        map.dragging.enable();
        map.scrollWheelZoom.enable();
      } else {
        map.dragging.disable();
        map.scrollWheelZoom.disable();
      }
    });
  }

  /**
   * Aplica papel, margens e moldura de uma vez, reajustando os itens à nova área útil
   * (mesma regra da troca de papel). Um passo no histórico.
   */
  applyPageSetup(paper, showFrame, actionName, { coalesceKey = null } = {}) {
    const sizeChanged = paper.width !== this.paperSize.width || paper.height !== this.paperSize.height;
    this.items = PrintItemsManager.fitItemsToPaper(this.items, this.paperSize, paper);
    const guidesFollowPaper = !this.guidesLocked && this.guidesMatchGeneratorConfig(this.paperSize);
    this.paperSize = paper;
    this.showAbntMargins = showFrame !== false;
    // Guias geradas pelo painel (linhas/colunas) acompanham o novo papel e margens; guias movidas ou criadas à mão ficam como estão
    if (guidesFollowPaper) this.manualGuides = PrintItemsManager.computeGridGuides(paper, this.guideGeneratorConfig);
    this.canvasEngine?.renderManualGuides?.();
    this.updatePaperSheetDOM();
    this.renderAllItems();
    this.updatePropertiesPanel();
    if (sizeChanged) setTimeout(() => this.canvasEngine.zoomFit(), 50);
    this.pushHistoryState(actionName, { coalesceKey });
  }

  /** As guias atuais são exatamente as geradas pela configuração do painel para este papel (ninguém as mexeu)? */
  guidesMatchGeneratorConfig(paper) {
    const cfg = this.guideGeneratorConfig;
    if (!cfg || !((cfg.rows || 0) > 0 || (cfg.cols || 0) > 0)) return false;
    const cur = this.manualGuides || { x: [], y: [] };
    const gen = PrintItemsManager.computeGridGuides(paper, cfg);
    const same = (a = [], b = []) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.01);
    return same(cur.x, gen.x) && same(cur.y, gen.y);
  }

  /** Troca a folha mantendo os itens do usuário e as margens personalizadas (pode ser desfeito) */
  setPaperSize(sizeKey) {
    if (sizeKey === 'CUSTOM') {
      if (this.paperSize.id === 'CUSTOM') return;
      const custom = PrintItemsManager.customPaper(this.paperSize.width, this.paperSize.height, this.paperSize);
      this.paperSize = custom;
      this.updatePropertiesPanel();
      this.pushHistoryState('Folha Personalizada');
      return;
    }
    const target = this.paperSizes[sizeKey];
    if (!target || target.id === this.paperSize.id) return;
    const paper = this.paperSize.margins
      ? PrintItemsManager.withMargins(target, PrintItemsManager.sheetMargins(this.paperSize))
      : target;
    this.applyPageSetup(paper, this.showAbntMargins, `Folha ${target.name}`);
  }

  /** Define dimensões personalizadas (em mm) ou reconhece um padrão equivalente */
  setCustomPaperDimensions(width, height) {
    const cleanW = Math.min(5000, Math.max(50, Math.round((Number(width) || this.paperSize.width) * 2) / 2));
    const cleanH = Math.min(5000, Math.max(50, Math.round((Number(height) || this.paperSize.height) * 2) / 2));
    if (cleanW === this.paperSize.width && cleanH === this.paperSize.height) {
      this.updatePropertiesPanel();
      return;
    }
    const std = Object.values(this.paperSizes).find(p => p.width === cleanW && p.height === cleanH);
    const base = std || PrintItemsManager.customPaper(cleanW, cleanH, this.paperSize);
    const paper = (std && this.paperSize.margins)
      ? PrintItemsManager.withMargins(std, PrintItemsManager.sheetMargins(this.paperSize))
      : base;
    this.applyPageSetup(paper, this.showAbntMargins, `Folha ${paper.name}`, { coalesceKey: 'paper-dimensions' });
  }

  /** Alterna orientação da folha (landscape / portrait) trocando largura e altura */
  setPaperOrientation(orientation) {
    const isLandscape = this.paperSize.width >= this.paperSize.height;
    if ((orientation === 'landscape' && isLandscape) || (orientation === 'portrait' && !isLandscape)) return;
    this.setCustomPaperDimensions(this.paperSize.height, this.paperSize.width);
  }

  /** Cria guias estilo InDesign a partir da quantidade de linhas/colunas e espaçamento */
  applyGridGuides(partial = {}, { announce = false } = {}) {
    if (this.readOnly) return;
    if (this.guidesLocked) { this.notifyGuidesLocked(); this.updatePropertiesPanel(); return; }
    this.guideGeneratorConfig = { ...(this.guideGeneratorConfig || {}), ...partial };
    const cfg = this.guideGeneratorConfig;
    const generated = PrintItemsManager.computeGridGuides(this.paperSize, cfg);
    if (cfg.replace !== false) {
      this.manualGuides = generated;
    } else {
      const cur = this.manualGuides || { x: [], y: [] };
      this.manualGuides = {
        x: [...new Set([...(cur.x || []), ...generated.x])].sort((a, b) => a - b),
        y: [...new Set([...(cur.y || []), ...generated.y])].sort((a, b) => a - b)
      };
    }
    this.canvasEngine?.renderManualGuides?.();
    this.updatePropertiesPanel();
    this.pushHistoryState('Criar Guias na Folha', { coalesceKey: 'paper-grid-guides' });
    if (announce) {
      const total = (generated.x?.length || 0) + (generated.y?.length || 0);
      UIToast.notificar({
        tipo: total > 0 ? 'sucesso' : 'informativo',
        titulo: 'Guias atualizadas',
        mensagem: total > 0 ? `${generated.x.length} verticais e ${generated.y.length} horizontais aplicadas.` : 'Nenhuma guia gerada (defina linhas ou colunas > 0).',
        duracao: 2200
      });
    }
  }

  notifyGuidesLocked() {
    UIToast.notificar({ tipo: 'alerta', titulo: 'Guias travadas', mensagem: 'Destrave as guias para alterá-las.', duracao: 2000 });
  }

  setGuidesLocked(locked) {
    this.guidesLocked = Boolean(locked);
    this.canvasEngine?.renderManualGuides?.();
    this.updatePropertiesPanel();
  }

  /** Seleciona uma guia (ou limpa com null): as propriedades aparecem na aba Item */
  selectGuide(axis, val) {
    this.selectItem(null);
    this.selectedGuide = axis ? { axis, val } : null;
    if (this.selectedGuide) this.panelTab = 'item';
    this.canvasEngine?.renderManualGuides?.();
    this.updatePropertiesPanel();
  }

  /** Move a guia `from` para `to` (mm), dentro da folha e sem duplicar outra */
  moveGuide(axis, from, to) {
    if (this.readOnly || (axis !== 'x' && axis !== 'y')) return false;
    if (this.guidesLocked) { this.notifyGuidesLocked(); this.canvasEngine?.renderManualGuides?.(); return false; }
    const limit = axis === 'x' ? this.paperSize.width : this.paperSize.height;
    const target = Math.min(limit, Math.max(0, Math.round((Number(to) || 0) * 10) / 10));
    const list = this.manualGuides?.[axis];
    const idx = list ? list.findIndex(v => Math.abs(v - from) < 0.01) : -1;
    if (idx < 0 || Math.abs(target - from) < 0.01) { this.selectGuide(axis, from); return false; }
    list.splice(idx, 1);
    if (!list.some(v => Math.abs(v - target) < 0.01)) list.push(target);
    list.sort((a, b) => a - b);
    this.selectGuide(axis, target);
    this.pushHistoryState(`Mover Guia ${axis.toUpperCase()} ${target}mm`, { coalesceKey: `guide-move:${axis}` });
    return true;
  }

  deleteSelectedGuide() {
    const g = this.selectedGuide;
    if (!g) return;
    this.canvasEngine?.removeManualGuide(g.axis, g.val);
  }

  /** Remove todas as guias manuais da folha */
  clearManualGuides() {
    if (this.readOnly) return;
    if (this.guidesLocked) { this.notifyGuidesLocked(); return; }
    this.selectedGuide = null;
    this.manualGuides = { x: [], y: [] };
    this.guideGeneratorConfig = { ...(this.guideGeneratorConfig || {}), rows: 0, cols: 0 };
    this.canvasEngine?.renderManualGuides?.();
    this.updatePropertiesPanel();
    this.pushHistoryState('Limpar Guias');
    UIToast.notificar({ tipo: 'informativo', titulo: 'Guias removidas', mensagem: 'Todas as guias da folha foram limpas.', duracao: 1800 });
  }

  /** Altera um ou mais lados da margem (mm); `null` volta à ABNT */
  setMargins(partial) {
    const paper = partial
      ? PrintItemsManager.withMargins(this.paperSize, { ...PrintItemsManager.sheetMargins(this.paperSize), ...partial })
      : PrintItemsManager.withMargins(this.paperSize, null);
    const before = PrintItemsManager.sheetMargins(this.paperSize);
    const after = PrintItemsManager.sheetMargins(paper);
    if (['top', 'right', 'bottom', 'left'].every(k => before[k] === after[k])) {
      this.updatePropertiesPanel(); // devolve ao campo o valor válido
      return;
    }
    this.applyPageSetup(paper, this.showAbntMargins, partial ? 'Margens' : 'Margens ABNT', { coalesceKey: partial ? 'paper-margins' : null });
  }

  setAbntMargins(visible) {
    this.showAbntMargins = visible;
    this.updatePaperSheetDOM();
    this.updatePropertiesPanel();
    this.pushHistoryState(visible ? 'Exibir Moldura' : 'Ocultar Moldura');
  }

  applyPagePreset(presetId) {
    const preset = this.sheetsManager.loadPresets().find(p => p.id === presetId);
    if (!preset) return;
    const base = this.paperSizes[preset.paperSizeId]
      || (preset.paperSizeId === 'CUSTOM' && preset.width && preset.height
        ? PrintItemsManager.customPaper(preset.width, preset.height)
        : null);
    if (!base) return;
    this.applyPageSetup(PrintItemsManager.withMargins(base, preset.margins), preset.showFrame, `Pré-definição ${preset.name}`);
  }

  savePagePreset() {
    const m = PrintItemsManager.sheetMargins(this.paperSize);
    const suggestion = this.paperSize.margins
      ? `${this.paperSize.name} ${m.top}/${m.right}/${m.bottom}/${m.left}`
      : `${this.paperSize.name} ABNT`;
    solicitarTexto({ titulo: 'Salvar pré-definição de página', rotuloCampo: 'Nome da pré-definição', valorInicial: suggestion, rotuloConfirmar: 'Salvar pré-definição' }).then((name) => {
      if (!name) return;
      const preset = this.sheetsManager.addPreset(name, this.paperSize, this.showAbntMargins);
      this.updatePropertiesPanel();
      UIToast.notificar(preset
        ? { tipo: 'sucesso', titulo: 'Pré-definição salva', mensagem: preset.name, duracao: 2000 }
        : { tipo: 'erro', titulo: 'Pré-definição não salva', mensagem: 'Sem espaço no armazenamento do navegador.', duracao: 4000 });
    });
  }

  deletePagePreset(presetId) {
    const preset = this.sheetsManager.loadPresets().find(p => p.id === presetId);
    if (!preset) return;
    confirmarAcao({ titulo: 'Excluir pré-definição', mensagem: `Excluir a pré-definição "${preset.name}"?`, rotuloConfirmar: 'Excluir pré-definição', destrutivo: true }).then((ok) => {
      if (!ok) return;
      this.sheetsManager.deletePreset(presetId);
      this.updatePropertiesPanel();
    });
  }

  updatePaperSheetDOM(opts = {}) {
    const sheet = document.getElementById('cm-print-paper-sheet');
    const marginsFrame = document.getElementById('cm-abnt-margins-frame');
    if (!sheet) return;

    const wPx = this.paperSize.width * this.canvasEngine.mmToPx;
    const hPx = this.paperSize.height * this.canvasEngine.mmToPx;
    sheet.style.width = `${wPx}px`;
    sheet.style.height = `${hPx}px`;

    if (marginsFrame) {
      if (this.showAbntMargins) {
        marginsFrame.style.display = 'block';
        const m = PrintItemsManager.sheetMargins(this.paperSize);
        const px = this.canvasEngine.mmToPx;
        marginsFrame.style.left = `${m.left * px}px`;
        marginsFrame.style.top = `${m.top * px}px`;
        marginsFrame.style.right = `${m.right * px}px`;
        marginsFrame.style.bottom = `${m.bottom * px}px`;
      } else {
        marginsFrame.style.display = 'none';
      }
    }

    this.layoutItemsDOM(opts);
    this.canvasEngine.renderRulers();
    PrintStatusBar.update(this);
  }

  /**
   * Renderiza todos os itens do zero (chamado ao abrir ou mudar tamanho de folha)
   */
  renderAllItems() {
    const layer = document.getElementById('cm-print-items-layer');
    if (!layer) return;

    this.destroyLeafletMaps();

    layer.innerHTML = this.items.map((item, index) => {
      if (item.visible === false) return '';
      const isSel = this.selectedItemIds ? this.selectedItemIds.has(item.id) : (item.id === this.selectedItemId);
      const xPx = item.x * this.canvasEngine.mmToPx;
      const yPx = item.y * this.canvasEngine.mmToPx;
      const wPx = item.width * this.canvasEngine.mmToPx;
      const hPx = item.height * this.canvasEngine.mmToPx;

      // O conteúdo é montado na medida de 100% (px = mm × 3,78) e escalado por transform:
      // textos, mapas e a extensão visível ficam idênticos em qualquer zoom da prancheta.
      const rotStyle = this.getItemRotationStyle(item);
      return `
        <div class="cm-print-item ${isSel ? 'selected' : ''} ${item.locked ? 'locked' : ''}"
             data-item-id="${item.id}"
             data-item-type="${item.type}"
             style="left: ${xPx}px; top: ${yPx}px; width: ${wPx}px; height: ${hPx}px; z-index: ${index + 1};${rotStyle}">
          <div class="cm-item-scaler" style="${this.getScalerStyle(item)}">${this.getItemInnerContent(item)}</div>
          ${isSel && !item.locked && (!this.selectedItemIds || this.selectedItemIds.size <= 1) ? this.getResizeHandlesHTML() : ''}
        </div>
      `;
    }).join('');

    this.mountLeafletMaps();
    this.refreshLegends();
    this.canvasEngine.bindInteractions(layer);
  }

  getItemInnerContent(item) {
    if (item.type === 'map' || item.type === 'inset_map') {
      return `
        <div class="cm-item-map-frame ${this._isMapPanAllowed(item) ? 'pan-enabled' : ''}">
          <div id="leaf-map-${item.id}" class="cm-item-map-canvas" data-composer-map-id="${item.id}"></div>
        </div>
      `;
    } else if (item.type === 'north_arrow') {
      return PrintItemsManager.getNorthArrowSVG(item.arrowStyle || 'classic', item.rotation || 0, item.color || '#000000');
    } else if (item.type === 'scale_bar') {
      return PrintItemsManager.renderScaleBar(item, item.scale || 10000);
    } else if (item.type === 'legend') {
      return PrintItemsManager.renderItemCanvas(item);
    } else if (item.type === 'title_block') {
      return PrintItemsManager.renderItemCanvas(item);
    } else if (item.type === 'table_vertices') {
      const targetId = item.targetFeatureId || (this.atlas?.isActive?.() ? this.atlas.getCurrentFeature()?.id : null);
      return PrintItemsManager.renderVerticesTable({ ...item, targetFeatureId: targetId }, this.features, this.layers, {
        items: this.items,
        atlasFeatureId: this.atlas?.isActive?.() ? this.atlas.getCurrentFeature()?.id : null
      });
    } else if (item.type === 'text_block') {
      const evalText = this.atlas?.isActive?.() ? this.atlas.evaluateExpressions(item.text) : item.text;
      const evalTitle = this.atlas?.isActive?.() ? this.atlas.evaluateExpressions(item.title) : item.title;
      return PrintItemsManager.renderTextBlock({ ...item, text: evalText, title: evalTitle });
    } else if (item.type === 'drawing') {
      return PrintItemsManager.renderItemCanvas(item);
    } else if (item.type === 'image') {
      return PrintItemsManager.renderImage(item);
    } else if (item.type === 'label') {
      return PrintItemsManager.renderLabel({ ...item, text: this.atlas?.isActive?.() ? this.atlas.evaluateExpressions(item.text) : item.text });
    }
    return '';
  }

  getResizeHandlesHTML() {
    return `
      <div class="cm-resize-handle nw" data-handle="nw"></div>
      <div class="cm-resize-handle n" data-handle="n"></div>
      <div class="cm-resize-handle ne" data-handle="ne"></div>
      <div class="cm-resize-handle e" data-handle="e"></div>
      <div class="cm-resize-handle se" data-handle="se"></div>
      <div class="cm-resize-handle s" data-handle="s"></div>
      <div class="cm-resize-handle sw" data-handle="sw"></div>
      <div class="cm-resize-handle w" data-handle="w"></div>
    `;
  }

  /**
   * Seleciona um item SEM recriar os mapas Leaflet (preservação de zoom e pan)
   */
  selectItem(itemId, { additive = false, fromPanel = false } = {}) {
    if (this.selectedGuide) {
      this.selectedGuide = null;
      this.canvasEngine?.renderManualGuides?.();
    }
    // Selecionar no desenho leva o painel à aba do item; pela lista, ele fica onde está
    if (itemId && !fromPanel) this.panelTab = 'item';
    if (!itemId) {
      this.selectedItemIds.clear();
    } else if (additive) {
      if (this.selectedItemIds.has(itemId)) {
        if (this.selectedItemIds.size > 1) {
          this.selectedItemIds.delete(itemId);
        }
      } else {
        this.selectedItemIds.add(itemId);
      }
    } else {
      this.selectedItemIds.clear();
      this.selectedItemIds.add(itemId);
    }

    this._syncSelectionDOM();
    if (this.interactionMode === 'content_pan') this._syncMapPanState();
    this.updatePropertiesPanel();
    this.visibilityDialog?.followSelection();
  }

  _syncSelectionDOM() {
    if (typeof document === 'undefined') return;
    // Remove classes selected e alças anteriores em todos os itens
    document.querySelectorAll('.cm-print-item').forEach(el => {
      const id = el.getAttribute('data-item-id');
      const isSelected = this.selectedItemIds.has(id);
      el.classList.toggle('selected', isSelected);
      el.querySelectorAll('.cm-resize-handle').forEach(h => h.remove());

      // Alças de resize só no item único selecionado
      if (isSelected && this.selectedItemIds.size === 1) {
        const item = this.items.find(i => i.id === id);
        if (item && !item.locked) {
          el.insertAdjacentHTML('beforeend', this.getResizeHandlesHTML());
        }
      }
    });
  }

  selectItems(itemIds = []) {
    if (this.selectedGuide) {
      this.selectedGuide = null;
      this.canvasEngine?.renderManualGuides?.();
    }
    const validIds = new Set(this.items.map(i => i.id));
    this.selectedItemIds.clear();
    itemIds.forEach(id => {
      if (validIds.has(id)) this.selectedItemIds.add(id);
    });
    if (this.selectedItemIds.size > 0) this.panelTab = 'item';
    this._syncSelectionDOM();
    if (this.interactionMode === 'content_pan') this._syncMapPanState();
    this.updatePropertiesPanel();
    this.visibilityDialog?.followSelection();
  }

  deleteItems(itemIds = []) {
    const toDelete = itemIds.filter(id => {
      const it = this.items.find(i => i.id === id);
      return it && !it.locked;
    });
    if (!toDelete.length) return false;

    this.items = this.items.filter(i => !toDelete.includes(i.id));
    toDelete.forEach(id => this.selectedItemIds.delete(id));
    this.renderAllItems();
    this.updatePropertiesPanel();
    this.pushHistoryState(toDelete.length > 1 ? `Excluir ${toDelete.length} Itens` : 'Excluir Item');
    return true;
  }

  mountLeafletMaps() {
    this.items.forEach(item => {
      if ((item.type === 'map' || item.type === 'inset_map') && item.visible !== false) {
        const domEl = document.getElementById(`leaf-map-${item.id}`);
        if (domEl && !this.leafletMaps.has(item.id)) {
          // Mapa girado: o contêiner já nasce no tamanho que cobre o quadro
          this.layoutMapRotation(item);
          const canPan = this._isMapPanAllowed(item);
          const map = L.map(domEl, {
            attributionControl: false,
            zoomControl: false,
            doubleClickZoom: false,
            preferCanvas: true,
            // Zoom fracionário: a escala digitada no painel (ex.: 1:5.000) é aplicada exatamente
            zoomSnap: 0,
            zoomDelta: 0.5,
            // Scroll suave e pan sem inércia para evitar saltos bruscos em escalas grandes/zoom reduzido
            wheelPxPerZoomLevel: 240,
            wheelDebounceTime: 50,
            inertia: false,
            // Sem animação: a camada vetorial (canvas próprio) acompanha cada quadro sem defasagem
            zoomAnimation: false,
            fadeAnimation: false,
            dragging: canPan,
            scrollWheelZoom: canPan
          });

          // Adiciona Basemap configurado
          this.applyBasemapToMap(map, this.basemapFor(item));

          const savedView = item.view && Array.isArray(item.view.center) && Number.isFinite(item.view.zoom) ? item.view : null;

          if (item.type === 'inset_map') {
            // Centrado na área do projeto (o marcador de localização fica no meio do mapa)
            const pts = [];
            this.features.forEach(f => { if (f.visible !== false) this.pushBounds(pts, f.coordinates); });
            const valid = pts.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
            map.setView(valid.length ? L.latLngBounds(valid).getCenter() : [-15.78, -47.92], 4);
          } else {
            // Feições: desenhadas pela vista do mapa (mesmo desenho da exportação)
            const vectors = new PrintVectorLayer(() => this.vectorStateFor(item, map), () => this.vectorResolution()).addTo(map);
            this.vectorLayers.set(item.id, vectors);
            this.applyTempFrameState(item.id);
            const bounds = [];
            this.features.forEach(f => {
              const box = PrintMapRenderer.bboxOf(f);
              if (box && f.visible !== false) bounds.push([box[0], box[1]], [box[2], box[3]]);
            });
            if (bounds.length > 0) map.fitBounds(bounds, { padding: [20, 20] });
            else map.setView([-15.78, -47.92], 14);
          }

          // Restaura o enquadramento salvo da prancha (pan/zoom/escala feitos pelo usuário)
          if (savedView) map.setView(savedView.center, savedView.zoom, { animate: false });

          // Sincronização de zoom <-> escala e grade cartográfica dinâmica
          const updateGridAndScale = () => {
            // O mapa pode ter sido removido/recriado antes deste evento ou timeout (erro _leaflet_pos)
            if (this.leafletMaps.get(item.id) !== map) return;
            const center = map.getCenter();
            item.scale = PrintItemsManager.calculateScale(map.getZoom(), center.lat);

            // Mantém o campo de escala do painel igual à escala real do mapa
            const itemPanel = document.getElementById('print-item-props-panel');
            if (itemPanel && this.selectedItemId === item.id && document.activeElement !== itemPanel) {
              PrintPropertiesPanel.syncItemSection(itemPanel, this);
            }

            // Sincroniza barra de escala
            if (item.type === 'map') {
              this.items.filter(i => i.type === 'scale_bar').forEach(scaleBar => {
                scaleBar.scale = item.scale;
                const sbEl = document.querySelector(`[data-item-id="${scaleBar.id}"] .cm-item-scale-bar`);
                if (sbEl) sbEl.outerHTML = PrintItemsManager.renderScaleBar(scaleBar, item.scale);
              });

              // O carimbo mostra a escala do mapa principal
              this.items.filter(i => i.type === 'title_block').forEach(tb => this.refreshItemContent(tb));
              // Faixas de escala da vista mudam o que a legenda lista
              this.items.filter(i => i.type === 'legend' && PrintItemsManager.legendMapItem(i, this.items)?.id === item.id)
                .forEach(lg => this.drawItemCanvas(lg));

              // Sincroniza retângulo no Inset Map
              this.updateInsetMapExtent();
            }

            // Atualiza coordenadas reais da grade (e a remove quando desligada)
            const frame = domEl.parentElement;
            frame?.querySelector('.cm-item-grid-border')?.remove();
            if (frame && item.showGrid) {
              const b = PrintItemsManager.mapFrameBounds(map);
              frame.insertAdjacentHTML('beforeend', PrintItemsManager.renderMapGridBorder({
                north: b.getNorth(),
                south: b.getSouth(),
                west: b.getWest(),
                east: b.getEast()
              }, item.gridType || 'dms', item.gridFormat || 'crosses', item.gridLabelRot || 'vertical'));
            }
          };

          map.on('moveend zoomend', updateGridAndScale);
          // Registrado após o enquadramento inicial: só movimentos posteriores viram enquadramento salvo
          map.on('moveend', () => {
            if (this.leafletMaps.get(item.id) !== map) return;
            const c = map.getCenter();
            const z = map.getZoom();
            const prev = item.view;
            const changed = !prev
              || Math.abs((prev.center?.[0] ?? 0) - c.lat) > 1e-8
              || Math.abs((prev.center?.[1] ?? 0) - c.lng) > 1e-8
              || Math.abs((prev.zoom ?? 0) - z) > 1e-6;
            item.view = { center: [c.lat, c.lng], zoom: z };
            if (this.atlas?.isApplying) return;
            if (changed && !this._isRestoringHistory && this.interactionMode === 'content_pan') {
              this.pushHistoryState('Mover/Zoom no Mapa', { coalesceKey: `map-view:${item.id}` });
            } else {
              this.markDirty();
            }
          });
          const timer = setTimeout(() => {
            this.mapTimers.delete(timer);
            updateGridAndScale();
          }, 150);
          this.mapTimers.add(timer);
          this.mapRefreshers.set(item.id, updateGridAndScale);

          this.leafletMaps.set(item.id, map);
        }
      }
    });
  }

  pushBounds(boundsArr, coords) {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      boundsArr.push(coords);
    } else if (Array.isArray(coords[0])) {
      coords.forEach(c => this.pushBounds(boundsArr, c));
    }
  }

  applyBasemapToMap(map, basemapKey) {
    // Remove tiles existentes
    map.eachLayer(l => {
      if (l instanceof L.TileLayer) map.removeLayer(l);
    });

    // Mesma lista do mapa principal (aceita as chaves antigas das pranchas)
    const basemap = BasemapCatalog.get(basemapKey);
    map._cmBasemap = basemap.id;
    // O tema escuro do app pinta todo .leaflet-container com !important; na prancha vale o fundo escolhido
    map.getContainer().style.setProperty('background-color', BasemapCatalog.backgroundOf(basemap.id), 'important');
    basemap.tiles.forEach(t => {
      // Acima do zoom nativo os tiles são ampliados: escalas grandes (1:200) continuam possíveis
      L.tileLayer(t.url, { maxNativeZoom: t.maxNativeZoom, maxZoom: 23, crossOrigin: true }).addTo(map);
    });
  }

  /** Estado da camada vetorial de um mapa: vista efetiva + filtros casados (cache por vista) */
  vectorStateFor(item, map, { forExport = false } = {}) {
    if (item.type !== 'map') return null;
    const view = PrintViewResolver.effectiveView(item, this.library);
    const key = JSON.stringify([view.followProject, view.filters, this.library?.filters || []]);
    let cached = this.resolveCache.get(item.id);
    if (!cached || cached.key !== key || cached.features !== this.features || cached.layers !== this.layers) {
      const ctx = PrintViewResolver.prepare(view, { features: this.features, layers: this.layers, library: this.library });
      cached = { key, features: this.features, layers: this.layers, ctx };
      this.resolveCache.set(item.id, cached);
    }
    // Escala ao vivo (durante o zoom o item ainda não foi atualizado) para as faixas de escala
    const scale = map ? PrintItemsManager.calculateScale(map.getZoom(), map.getCenter().lat) : item.scale;
    return {
      features: this.features,
      layers: this.layers,
      // Temporários e "Revelar ocultos" são só da tela: a exportação sai como a vista salva
      resolveCtx: {
        ...cached.ctx,
        view,
        scale,
        temp: forExport ? null : (this.tempViews.get(item.id) || null),
        reveal: !forExport && this.revealHidden.has(item.id),
        atlasHighlight: this.atlas?.highlightContextFor?.(item.id) || null
      },
      pxPerMm: PrintCanvasEngine.BASE_PX_PER_MM
    };
  }

  /** Marca o mapa com isolar/ocultar temporário ou "Revelar ocultos" ativos (borda colorida) */
  applyTempFrameState(itemId) {
    const frame = document.querySelector(`[data-item-id="${itemId}"] .cm-item-map-frame`);
    if (!frame) return;
    frame.classList.toggle('cm-temp-view', this.tempViews.has(itemId));
    frame.classList.toggle('cm-reveal-hidden', this.revealHidden.has(itemId));
  }

  /**
   * Isolar/ocultar temporário (padrão Revit): `temp` = { isolateLayers, hideLayers,
   * isolateFeatures, hideFeatures } com Sets de ids; null restaura. Não entra no histórico.
   */
  setTempView(itemId, temp) {
    if (temp) this.tempViews.set(itemId, temp);
    else this.tempViews.delete(itemId);
    this.applyTempFrameState(itemId);
    this.redrawMapVectors(itemId);
    if (this.selectedItemId === itemId) this.updatePropertiesPanel();
  }

  /** Liga/desliga "Revelar ocultos": o que a vista esconde aparece em magenta e um clique religa */
  async toggleRevealHidden(itemId) {
    if (this.revealHidden.has(itemId)) {
      this.revealHidden.delete(itemId);
      this.cancelPick();
    } else {
      this.revealHidden.add(itemId);
    }
    this.applyTempFrameState(itemId);
    this.redrawMapVectors(itemId);
    if (this.selectedItemId === itemId) this.updatePropertiesPanel();
    // Enquanto revela, cada clique numa feição oculta a religa nesta vista
    while (this.revealHidden.has(itemId) && this.isOpen) {
      const feat = await this.pickFeature(itemId, { message: 'Revelar ocultos: clique numa feição em magenta para religá-la nesta vista (Esc encerra).' });
      if (!feat) {
        if (this.revealHidden.has(itemId)) this.toggleRevealHidden(itemId);
        return;
      }
      this.unhideFeature(itemId, feat);
    }
  }

  /** Religa uma feição oculta na vista, desfazendo o que a escondia */
  unhideFeature(itemId, feat) {
    const item = this.items.find(i => i.id === itemId);
    if (!item) return false;
    const view = PrintViewResolver.effectiveView(item, this.library);
    const ctx = { ...PrintViewResolver.prepare(view, { features: this.features, layers: this.layers, library: this.library, scale: item.scale }), view };
    const reason = PrintViewResolver.hiddenReason(feat, ctx);
    if (!reason) return false;
    if ((reason === 'layer' || reason === 'scale') && PrintViewResolver.isLockedByTemplate(item, this.library, 'layers')) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Controlado pelo modelo de vista', mensagem: 'A camada está oculta pelo modelo. Edite o modelo para religá-la.', duracao: 4000 });
      return false;
    }
    return this.updateMapView(itemId, (v) => {
      if (reason === 'layer') PrintViewEdits.setVisible(v, 'layer', feat.layerId, true);
      else if (reason === 'scale') {
        PrintViewEdits.setField(v, 'layer', feat.layerId, 'minScale', null);
        PrintViewEdits.setField(v, 'layer', feat.layerId, 'maxScale', null);
      } else if (reason === 'element') PrintViewEdits.setField(v, 'element', feat.id, 'visible', null);
      else PrintViewEdits.setField(v, 'element', feat.id, 'visible', true); // filtro ou espelho do projeto
    }, `Revelar ${feat.name || 'feição'}`);
  }

  /**
   * Espera um clique numa feição do mapa da prancha (Esc cancela). Devolve a feição ou null.
   * O clique não arrasta o item: é capturado antes da prancheta.
   */
  pickFeature(itemId, { message = 'Clique numa feição do mapa (Esc cancela).' } = {}) {
    this.cancelPick();
    const item = this.items.find(i => i.id === itemId);
    const map = this.leafletMaps.get(itemId);
    const frame = document.querySelector(`[data-item-id="${itemId}"] .cm-item-map-frame`);
    if (!item || !map || !frame) return Promise.resolve(null);
    const banner = document.getElementById('cm-print-pick-banner');
    if (banner) {
      banner.querySelector('[data-pick-text]').textContent = message;
      banner.classList.remove('hidden');
    }
    frame.classList.add('cm-picking');
    return new Promise((resolve) => {
      const finish = (feat) => {
        frame.removeEventListener('mousedown', onDown, true);
        window.removeEventListener('keydown', onKey, true);
        frame.classList.remove('cm-picking');
        banner?.classList.add('hidden');
        this._pick = null;
        PrintStatusBar.updateHints(this);
        resolve(feat);
      };
      const onDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const el = map.getContainer();
        const rect = el.getBoundingClientRect();
        // O mapa é escalado pela prancheta e pode estar girado: do clique (tela) para px do contêiner,
        // desfazendo a rotação em torno do centro
        const k = frame.getBoundingClientRect().width / (frame.offsetWidth || 1) || 1;
        const a = -((Number(item.rotation) || 0) * Math.PI) / 180;
        const dx = (e.clientX - (rect.left + rect.width / 2)) / k;
        const dy = (e.clientY - (rect.top + rect.height / 2)) / k;
        const point = {
          x: el.offsetWidth / 2 + dx * Math.cos(a) - dy * Math.sin(a),
          y: el.offsetHeight / 2 + dx * Math.sin(a) + dy * Math.cos(a)
        };
        const state = this.vectorStateFor(item, map);
        const feat = state && PrintMapRenderer.hitTest({ ...state, project: (ll) => map.latLngToContainerPoint(ll), point });
        if (feat) finish(feat);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish(null);
        }
      };
      frame.addEventListener('mousedown', onDown, true);
      window.addEventListener('keydown', onKey, true);
      this._pick = { finish };
      PrintStatusBar.updateHints(this);
    });
  }

  cancelPick() {
    this._pick?.finish(null);
  }

  /** Pixels de tela por px CSS do mapa (zoom da prancheta × densidade da tela) */
  vectorResolution() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return Math.min(4, dpr * Math.max(1, this.canvasEngine?.zoom || 1));
  }

  /** Redesenha as feições de um mapa (ou de todos) depois de mudar a vista */
  redrawMapVectors(itemId = null) {
    if (itemId) this.vectorLayers.get(itemId)?.redraw();
    else this.vectorLayers.forEach(v => v.redraw());
  }

  updateInsetMapExtent() {
    const mainMapItem = this.items.find(i => i.type === 'map');
    const insetItem = this.items.find(i => i.type === 'inset_map');
    if (!mainMapItem || !insetItem) return;

    const mainMap = this.leafletMaps.get(mainMapItem.id);
    const insetMap = this.leafletMaps.get(insetItem.id);
    if (!mainMap || !insetMap) return;

    const b = PrintItemsManager.mapFrameBounds(mainMap);
    const bounds = [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]];
    const style = { color: '#ff2244', weight: 1.5, fillColor: '#ff2244', fillOpacity: 0.25 };

    if (!this.insetExtentLayer) {
      this.insetExtentLayer = L.rectangle(bounds, style);
      this.insetMarkerLayer = L.circleMarker(b.getCenter(), { ...style, radius: 4, weight: 2, fillOpacity: 0.85 });
    }
    this.insetExtentLayer.setBounds(bounds);
    this.insetMarkerLayer.setLatLng(b.getCenter());

    // Área pequena demais para o retângulo aparecer: mostra um ponto no centro
    const locator = PrintItemsManager.insetLocator(
      insetMap.latLngToContainerPoint([b.getNorth(), b.getWest()]),
      insetMap.latLngToContainerPoint([b.getSouth(), b.getEast()])
    );
    const show = locator.type === 'rect' ? this.insetExtentLayer : this.insetMarkerLayer;
    const hide = locator.type === 'rect' ? this.insetMarkerLayer : this.insetExtentLayer;
    if (insetMap.hasLayer(hide)) insetMap.removeLayer(hide);
    if (!insetMap.hasLayer(show)) show.addTo(insetMap);
  }

  applyMapScaleAndRotation(item) {
    const map = this.leafletMaps.get(item.id);
    const domEl = document.getElementById(`leaf-map-${item.id}`);
    if (map && domEl) {
      const center = map.getCenter();
      const targetZoom = PrintItemsManager.calculateZoom(item.scale, center.lat);
      // Sem animação: a escala digitada vale na hora (e os eventos de grade/escala disparam já)
      map.setZoom(targetZoom, { animate: false });
      this.layoutMapRotation(item);
    }
  }

  /**
   * Gira o mapa dentro do quadro sem cantos vazios: com rotação, o contêiner do Leaflet cresce só o
   * suficiente para cobrir o quadro (centrado nele, cortado pelo quadro); sem rotação volta ao tamanho do quadro.
   * O centro e a escala do mapa não mudam (o aumento é simétrico).
   */
  layoutMapRotation(item) {
    const domEl = document.getElementById(`leaf-map-${item.id}`);
    const frame = domEl?.parentElement;
    if (!domEl || !frame) return;
    const rot = Number(item.rotation) || 0;
    const size = PrintItemsManager.rotatedMapSize(frame.clientWidth, frame.clientHeight, rot);
    const props = ['position', 'left', 'top', 'width', 'height', 'transform'];
    if (!size) {
      props.forEach(p => domEl.style.removeProperty(p));
    } else {
      const set = (p, v) => domEl.style.setProperty(p, v, 'important');
      set('position', 'absolute');
      set('width', `${size.width}px`);
      set('height', `${size.height}px`);
      set('left', `${(frame.clientWidth - size.width) / 2}px`);
      set('top', `${(frame.clientHeight - size.height) / 2}px`);
      set('transform', `rotate(${rot}deg)`);
    }
    // Centro preservado: o Leaflet reposiciona o mapa quando o contêiner muda de tamanho
    this.leafletMaps.get(item.id)?.invalidateSize({ animate: false });
  }

  destroyLeafletMaps() {
    this.leafletMaps.forEach((map) => {
      try { map.remove(); } catch (e) { /* ignore */ }
    });
    this.leafletMaps.clear();
    this.vectorLayers.clear();
    this.resolveCache.clear();
    this.mapRefreshers.clear();
    this.mapTimers.forEach(t => clearTimeout(t));
    this.mapTimers.clear();
    this.insetExtentLayer = null;
    this.insetMarkerLayer = null;
  }

  getItemRotationStyle(item) {
    if (item?.type !== 'label' && item?.type !== 'image') return '';
    const rot = Number(item.rotation) || 0;
    return rot ? ` transform: rotate(${rot}deg);` : '';
  }

  getScalerStyle(item) {
    const base = PrintCanvasEngine.BASE_PX_PER_MM;
    return `width: ${item.width * base}px; height: ${item.height * base}px; transform: scale(${this.canvasEngine.zoom});`;
  }

  updateItemPositionDOM(item, invalidateMap = true) {
    const el = document.querySelector(`[data-item-id="${item.id}"]`);
    if (el) {
      el.style.left = `${item.x * this.canvasEngine.mmToPx}px`;
      el.style.top = `${item.y * this.canvasEngine.mmToPx}px`;
      el.style.width = `${item.width * this.canvasEngine.mmToPx}px`;
      el.style.height = `${item.height * this.canvasEngine.mmToPx}px`;
      if (item.type === 'label' || item.type === 'image') {
        const rot = Number(item.rotation) || 0;
        el.style.transform = rot ? `rotate(${rot}deg)` : '';
      }
      const scaler = el.querySelector(':scope > .cm-item-scaler');
      if (scaler) scaler.style.cssText = this.getScalerStyle(item);
      // As linhas da tabela dependem da altura: ao mudar o tamanho refaz a tabela e as continuações dela
      if (item.type === 'table_vertices') {
        const size = `${item.width}x${item.height}`;
        if (el.dataset.tableSize !== size) {
          el.dataset.tableSize = size;
          if (scaler) scaler.innerHTML = this.getItemInnerContent(item);
          this.refreshTableContinuations(item.id);
        }
      }
    }
    const map = this.leafletMaps.get(item.id);
    // Mapa girado: o contêiner acompanha o novo tamanho do quadro (e já reavalia o tamanho do Leaflet)
    if (map && invalidateMap && Number(item.rotation)) this.layoutMapRotation(item);
    else if (map && invalidateMap) map.invalidateSize();
    if (PrintItemsManager.CANVAS_ITEM_TYPES.has(item.type)) this.drawItemCanvas(item);
  }

  /** Redesenha só o conteúdo de um item; mapas só atualizam grade e escala (o Leaflet não é recriado) */
  refreshItemContent(item) {
    const target = typeof item === 'string' ? this.items.find(i => i.id === item) : item;
    if (!target) return;
    if (target.type === 'map' || target.type === 'inset_map') {
      this.mapRefreshers.get(target.id)?.();
      this.redrawMapVectors(target.id);
      return;
    }
    const box = document.querySelector(`[data-item-id="${target.id}"]`);
    if (box && (target.type === 'label' || target.type === 'image')) {
      const rot = Number(target.rotation) || 0;
      box.style.transform = rot ? `rotate(${rot}deg)` : '';
    }
    const scaler = document.querySelector(`[data-item-id="${target.id}"] > .cm-item-scaler`);
    if (scaler) scaler.innerHTML = this.getItemInnerContent(target);
    if (PrintItemsManager.CANVAS_ITEM_TYPES.has(target.type)) this.drawItemCanvas(target);
    if (target.type === 'table_vertices') this.refreshTableContinuations(target.id);
  }

  /** Refaz as tabelas de continuação (em cadeia) de uma tabela: o início delas depende do que cabe nela */
  refreshTableContinuations(itemId, seen = new Set([itemId])) {
    this.items.filter(i => i.type === 'table_vertices' && i.continuesFrom === itemId && !seen.has(i.id)).forEach((dep) => {
      seen.add(dep.id);
      const scaler = document.querySelector(`[data-item-id="${dep.id}"] > .cm-item-scaler`);
      if (scaler) scaler.innerHTML = this.getItemInnerContent(dep);
      this.refreshTableContinuations(dep.id, seen);
    });
  }

  /** Entradas da legenda: camadas e filtros que aparecem na vista do mapa vinculado */
  legendEntriesFor(item) {
    const mapItem = PrintItemsManager.legendMapItem(item, this.items);
    if (!mapItem) return [];
    const view = PrintViewResolver.effectiveView(mapItem, this.library);
    return PrintItemsManager.applyLegendCustom(PrintViewResolver.legendEntries(view, {
      features: this.features,
      layers: this.layers,
      library: this.library,
      scale: mapItem.scale,
      hiddenLayerIds: item.hiddenLayerIds
    }), item);
  }

  /**
   * Desenha um item em canvas (legenda, carimbo) com o mesmo código da exportação,
   * na nitidez do zoom atual da prancheta
   */
  drawItemCanvas(item) {
    const canvas = document.querySelector(`[data-item-canvas="${item.id}"]`);
    if (!canvas) return;
    const base = PrintCanvasEngine.BASE_PX_PER_MM;
    const res = this.vectorResolution();
    canvas.width = Math.max(1, Math.round(item.width * base * res));
    canvas.height = Math.max(1, Math.round(item.height * base * res));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.drawCanvasItem(ctx, item, base * res);
  }

  /** Conteúdo de um item em canvas, com o contexto no canto do item (tela e exportação) */
  drawCanvasItem(ctx, item, pxPerMm) {
    if (item.type === 'legend') {
      PrintLegendRenderer.draw(ctx, {
        entries: this.legendEntriesFor(item),
        wMm: item.width,
        hMm: item.height,
        pxPerMm,
        title: PrintItemsManager.legendTitle(item),
        columns: item.legendColumns,
        font: item.fontFamily,
        showFeatureCount: !!item.showFeatureCount,
        showAreaHa: !!item.showAreaHa,
        showHeaderBg: item.showHeaderBg !== false,
        headerColor: item.headerColor || '#000000',
        showBorder: item.showBorder !== false,
        bgOpacity: item.bgOpacity ?? 0.95,
        fontPt: item.legendFontPt || 0,
        textColor: item.legendTextColor || '#000000',
        swatchScale: item.legendSwatchScale || 100,
        rowGapMm: item.legendRowGapMm || 0,
        padMm: item.legendPadMm ?? 2,
        borderColor: item.legendBorderColor || '#000000',
        borderMm: item.legendBorderMm ?? 0.35,
        autoFit: item.legendAutoFit !== false
      });
    } else if (item.type === 'drawing') {
      PrintDrawing.paint(ctx, item, pxPerMm);
    } else if (item.type === 'title_block') {
      PrintTitleBlockRenderer.draw(ctx, {
        item,
        projectName: this.projectName,
        mapScale: this.items.find(i => i.type === 'map')?.scale,
        mapCenter: this.items.find(i => i.type === 'map')?.view?.center,
        wMm: item.width,
        hMm: item.height,
        pxPerMm,
        evaluator: (txt) => (this.atlas?.isActive?.() ? this.atlas.evaluateExpressions(txt) : txt)
      });
    }
  }

  /** Redesenha legendas e carimbos (vista do mapa mudou, ou o zoom da prancheta pede outra nitidez) */
  refreshLegends() {
    this.items
      .filter(i => PrintItemsManager.CANVAS_ITEM_TYPES.has(i.type) && i.visible !== false)
      .forEach(i => this.drawItemCanvas(i));
  }

  /** Reposiciona todos os itens após mudança de zoom (os mapas não mudam de tamanho: só o transform) */
  layoutItemsDOM({ deferVectors = false } = {}) {
    this.items.forEach(item => {
      if (item.visible !== false) this.updateItemPositionDOM(item, false);
    });
    // A nitidez das feições acompanha o zoom da prancheta. Durante o zoom contínuo o redesenho de todas
    // as feições é o item mais caro: o canvas antigo é só escalado pelo CSS e refeito quando o zoom para.
    if (deferVectors) this.scheduleVectorRedraw();
    else this.redrawMapVectors();
  }

  /** Redesenha as feições dos mapas depois que o zoom da prancheta ficar parado por um instante */
  scheduleVectorRedraw(delay = 120) {
    clearTimeout(this._vectorRedrawTimer);
    this._vectorRedrawTimer = setTimeout(() => {
      this._vectorRedrawTimer = null;
      if (this.isOpen) this.redrawMapVectors();
    }, delay);
  }

  /** Reaplica a ordem do vetor `items` como empilhamento (z-index) sem recriar os mapas */
  applyItemStacking() {
    this.items.forEach((item, index) => {
      const el = document.querySelector(`.cm-print-item[data-item-id="${item.id}"]`);
      if (el) el.style.zIndex = String(index + 1);
    });
  }

  /** Move `id` para logo acima (frente) ou abaixo (atrás) de `refId` na pilha */
  moveItemRelative(id, refId, place = 'above') {
    if (id === refId) return false;
    const from = this.items.findIndex(i => i.id === id);
    if (from === -1 || !this.items.some(i => i.id === refId)) return false;
    const [item] = this.items.splice(from, 1);
    const refIdx = this.items.findIndex(i => i.id === refId);
    this.items.splice(place === 'above' ? refIdx + 1 : refIdx, 0, item);
    this.applyItemStacking();
    this.updatePropertiesPanel();
    this.pushHistoryState('Reordenar Elementos');
    return true;
  }

  /** Sobe (+1) ou desce (-1) um nível na pilha */
  stepItemInStack(id, delta) {
    const idx = this.items.findIndex(i => i.id === id);
    const to = idx + delta;
    if (idx === -1 || to < 0 || to >= this.items.length) return false;
    const [item] = this.items.splice(idx, 1);
    this.items.splice(to, 0, item);
    this.applyItemStacking();
    this.updatePropertiesPanel();
    this.pushHistoryState('Reordenar Elementos');
    return true;
  }

  /** Renomeia um item; `name` nulo ou vazio mantém o nome atual */
  renameItem(id, name) {
    const it = this.items.find(i => i.id === id);
    const clean = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    if (it && clean && clean !== it.name) {
      it.name = clean;
      this.pushHistoryState('Renomear Item');
    }
    this.updatePropertiesPanel();
  }

  toggleItemLock(itemId) {
    const it = this.items.find(i => i.id === itemId);
    if (it) {
      it.locked = !it.locked;
      this.selectItem(this.selectedItemId);
      this.pushHistoryState(it.locked ? 'Bloquear Item' : 'Desbloquear Item');
    }
  }

  toggleItemVisibility(itemId) {
    const it = this.items.find(i => i.id === itemId);
    if (it) {
      it.visible = it.visible === false;
      this.renderAllItems();
      this.updatePropertiesPanel();
      this.pushHistoryState(it.visible ? 'Exibir Item' : 'Ocultar Item');
    }
  }

  /** Exclui um item; item bloqueado não é excluído (só o próprio bloqueio pode mudar) */
  deleteItem(itemId) {
    const it = this.items.find(i => i.id === itemId);
    if (!it) return false;
    if (it.locked) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Item bloqueado',
        mensagem: `Desbloqueie "${it.name || 'o item'}" antes de excluí-lo.`,
        duracao: 2500
      });
      return false;
    }
    this.items = this.items.filter(i => i.id !== itemId);
    this.selectedItemIds?.delete(itemId);
    this.renderAllItems();
    this.updatePropertiesPanel();
    this.pushHistoryState('Excluir Item');
    return true;
  }

  /** X/Y/L/A do painel de Item acompanham o arraste na folha, sem reconstruir o painel */
  syncItemGeometryPanel() {
    PrintPropertiesPanel.syncItemGeometry(this);
  }

  updatePropertiesPanel() {
    PrintStatusBar.updateHints(this); // seleção, guia ou travas mudaram: a dica do rodapé acompanha
    const mount = document.getElementById('cm-print-props-panel-mount');
    // Reconstruir o painel no meio do arraste do rótulo (scrub) destrói o elemento capturado:
    // adia a atualização para o fim do gesto
    if (mount && ['#print-paper-props-panel', '#print-item-props-panel'].some(sel => PrintPropertiesPanel.isPaperScrubbing(mount.querySelector(sel)))) {
      if (!this._panelUpdateDeferred) {
        this._panelUpdateDeferred = true;
        const flush = () => {
          document.removeEventListener('pointerup', flush, true);
          document.removeEventListener('pointercancel', flush, true);
          setTimeout(() => {
            this._panelUpdateDeferred = false;
            this.updatePropertiesPanel();
          }, 0);
        };
        document.addEventListener('pointerup', flush, true);
        document.addEventListener('pointercancel', flush, true);
      }
      return;
    }
    if (mount) {
      // Preserva a rolagem ao reconstruir após cada seleção/arrasto (as seções abertas ficam em this.panelSections)
      const prevScroll = mount.querySelector('.cm-print-props-scroll')?.scrollTop || 0;
      const keptPaper = mount.querySelector('#print-paper-props-panel');
      const keptItem = mount.querySelector('#print-item-props-panel');
      // Quem usa o teclado não perde o lugar na lista ao bloquear, ocultar ou selecionar
      const focusSel = PrintPropertiesPanel.listFocusSelector(document.activeElement, mount);
      mount.innerHTML = PrintPropertiesPanel.render(this);
      // A seção da folha continua a mesma instância do componente na tela, só com as categorias atualizadas
      const freshPaper = mount.querySelector('#print-paper-props-panel');
      if (keptPaper && freshPaper) {
        PrintPropertiesPanel.syncPaperSection(keptPaper, this);
        freshPaper.replaceWith(keptPaper);
      }
      // O painel de Item também continua a mesma instância (foco e arrasto do kit preservados); bindEvents o sincroniza
      const freshItem = mount.querySelector('#print-item-props-panel');
      if (keptItem && freshItem) freshItem.replaceWith(keptItem);
      const scroller = mount.querySelector('.cm-print-props-scroll');
      if (scroller) scroller.scrollTop = prevScroll;
      PrintPropertiesPanel.bindEvents(this);
      if (focusSel) mount.querySelector(focusSel)?.focus({ preventScroll: true });
    }
  }

  /** Abre o editor do kit (<ui-canvas-prancha>) para o item Desenho */
  openDrawingEditor(itemId) {
    const item = this.items.find(i => i.id === itemId);
    return item ? PrintDrawingEditor.open(this, item) : null;
  }

  /** Ativa modo de desenho-criação na folha (arrastar retângulo) ou limpa para seleção normal */
  setPlacementTool(type = null) {
    const next = this.readOnly ? null : (type || null);
    if (next && this.interactionMode === 'content_pan') this.setInteractionMode?.('layout');
    if (this.canvasEngine) this.canvasEngine.placementType = next;
    if (typeof document !== 'undefined') {
      document.getElementById?.('cm-print-paper-sheet')?.classList.toggle('cm-placement-active', !!next);
      document.getElementById?.('cm-print-items-layer')?.classList.toggle('cm-placement-active', !!next);
      document.querySelectorAll?.('[data-ptb-action^="insert:"]')?.forEach(btn => {
        const targetType = btn.dataset.ptbAction?.slice('insert:'.length);
        btn.classList.toggle('is-placing', Boolean(next && targetType === next));
      });
    }
    PrintSideToolbox.updateActivePlacementTool?.(this);
    PrintStatusBar.updateHints(this);
  }

  /** Copia itens selecionados para a área de transferência interna da prancha */
  copySelectedItems() {
    const sel = this.getSelectedItems();
    if (!sel.length) return 0;
    this.clipboardItems = sel.map(it => JSON.parse(JSON.stringify(it)));
    return this.clipboardItems.length;
  }

  /** Recorta itens selecionados (ignora itens bloqueados) */
  cutSelectedItems() {
    if (this.readOnly) return 0;
    const count = this.copySelectedItems();
    if (!count) return 0;
    const deletableIds = this.getSelectedItems().filter(i => !i.locked).map(i => i.id);
    if (deletableIds.length) this.deleteItems(deletableIds);
    return deletableIds.length;
  }

  /** Cola itens da área de transferência interna com deslocamento seguro dentro da folha */
  pasteItems() {
    if (this.readOnly || !this.clipboardItems?.length) return [];
    const ts = Date.now();
    const pasted = [];
    this.clipboardItems.forEach((src, idx) => {
      const clone = JSON.parse(JSON.stringify(src));
      clone.id = `item-${clone.type}-${ts}-${idx}`;
      clone.name = `${clone.name || 'Item'} (Cópia)`;
      clone.locked = false;
      clone.x = (Number(src.x) || 10) + 6;
      clone.y = (Number(src.y) || 10) + 6;
      PrintItemsManager.clampItemToPaper(clone, this.paperSize);
      this.items.splice(PrintItemsManager.insertionIndex(this.items, clone.type), 0, clone);
      pasted.push(clone);
    });
    this.renderAllItems();
    if (pasted.length === 1) this.selectItem(pasted[0].id);
    else if (pasted.length > 1) this.selectItems(pasted.map(i => i.id));
    this.pushHistoryState(pasted.length > 1 ? `Colar ${pasted.length} Itens` : 'Colar Item');
    return pasted;
  }

  /** Copia os atributos visuais do item selecionado para reaplicar em outros objetos */
  copyItemStyle() {
    const sel = this.getSelectedItems()[0];
    if (!sel) return false;
    const keys = [
      'fillColor', 'strokeColor', 'strokeWidth', 'strokeStyle', 'borderRadius',
      'textColor', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
      'textAlign', 'verticalAlign', 'letterSpacing', 'headerBgColor', 'headerColor',
      'opacity', 'color', 'barColor', 'barStyle', 'showBorder', 'showTitle', 'columns'
    ];
    const style = {};
    keys.forEach(k => { if (sel[k] !== undefined) style[k] = sel[k]; });
    this.copiedStyle = style;
    return true;
  }

  /** Aplica o estilo copiado nos itens selecionados compatíveis */
  pasteItemStyle() {
    if (this.readOnly || !this.copiedStyle) return false;
    const targets = this.getSelectedItems().filter(i => !i.locked);
    if (!targets.length) return false;
    targets.forEach(it => {
      Object.entries(this.copiedStyle).forEach(([k, v]) => {
        if (k === 'columns' && it.type !== 'text_block') return;
        it[k] = v;
      });
      this.refreshItemContent(it);
    });
    this.updatePropertiesPanel();
    this.pushHistoryState(targets.length > 1 ? `Colar Estilo (${targets.length} itens)` : 'Colar Estilo');
    return true;
  }

  /** Contexto para resolver o intervalo de uma tabela de vértices / quadro de áreas */
  tableRangeContext() {
    return {
      items: this.items,
      features: this.features,
      layers: this.layers,
      atlasFeatureId: this.atlas?.enabled ? this.atlas.getCurrentFeature()?.id : null
    };
  }

  /**
   * Divide uma tabela (vértices ou quadro de áreas) que não cabe na altura atual criando uma tabela de
   * continuação vinculada: ela começa onde a anterior termina e acompanha o tamanho e as colunas dela.
   * Se a tabela já tem continuação, a nova entra no fim da cadeia.
   */
  splitVerticesTableContinuation(itemId) {
    if (this.readOnly) return null;
    let src = this.items.find(i => i.id === itemId && i.type === 'table_vertices');
    if (!src) return null;
    // Vai para o fim da cadeia (a continuação mais adiante)
    for (let guard = 0; guard < 20; guard++) {
      const next = this.items.find(i => i.type === 'table_vertices' && i.continuesFrom === src.id);
      if (!next) break;
      src = next;
    }

    const ctx = this.tableRangeContext();
    const range = PrintItemsManager.verticesTableRange(src, ctx);
    const data = PrintItemsManager.verticesTableData(src, ctx, range);
    const fit = PrintItemsManager.verticesTableFit(data, src.width || 80, src.height || 60, PrintItemsManager.resolveVerticesTableColumns(src), {
      showFooter: src.showFooter !== false
    });
    if (fit.hidden <= 0 || fit.shown <= 0) return null;

    const cont = JSON.parse(JSON.stringify(src));
    cont.id = `item-vert-cont-${Date.now()}`;
    cont.name = `${(src.name || 'Tabela').replace(/ \(Cont\.\)$/, '')} (Cont.)`;
    cont.continuesFrom = src.id;
    cont.startVertex = 1; // o início real vem da tabela anterior
    cont.endVertex = Number(src.endVertex) || 0;
    cont.locked = false;
    cont.x = (src.x || 10) + (src.width || 80) + 5;
    cont.y = src.y || 10;
    if (cont.x + cont.width > this.paperSize.width - 5) {
      cont.x = (src.x || 10) + 8;
      cont.y = (src.y || 10) + 8;
    }
    PrintItemsManager.clampItemToPaper(cont, this.paperSize);
    this.items.splice(this.items.indexOf(src) + 1, 0, cont);
    this.renderAllItems();
    this.selectItem(cont.id);
    this.pushHistoryState('Dividir Tabela em Continuação');
    return cont;
  }

  /** Insere um novo elemento cartográfico na prancha e o seleciona */
  insertItem(type, customRect = null) {
    if (this.readOnly) return null;
    const item = PrintItemsManager.createNewItem(type, this.projectName, this.items.length);
    if (!item) return null;
    if (customRect && Number.isFinite(customRect.width) && Number.isFinite(customRect.height)) {
      item.x = customRect.x;
      item.y = customRect.y;
      item.width = customRect.width;
      item.height = customRect.height;
    }
    PrintItemsManager.clampItemToPaper(item, this.paperSize);
    if (item.type === 'drawing') PrintDrawing.fillDefault(item);
    this.items.splice(PrintItemsManager.insertionIndex(this.items, item.type), 0, item);
    if (this.canvasEngine?.placementType) this.setPlacementTool(null);
    this.renderAllItems();
    this.selectItem(item.id);
    this.pushHistoryState('Inserir Item');
    return item;
  }

  bindEvents() {
    PrintToolbar.bind(this);
    PrintSideToolbox.bind(this);
    PrintStatusBar.bind(this);
    PrintAtlasBar.bind(this);

    document.querySelector('#cm-print-lock-banner [data-lock-edit]')?.addEventListener('click', () => this.cloud?.tryEdit());
    document.querySelector('#cm-print-pick-banner [data-pick-cancel]')?.addEventListener('click', () => this.cancelPick());

    const btnDismissBanner = document.getElementById('btn-dismiss-pan-banner');
    if (btnDismissBanner) btnDismissBanner.addEventListener('click', () => this.setInteractionMode('layout'));

    document.getElementById('btn-expand-props-panel')?.addEventListener('click', () => this.togglePropertiesPanel(false));
  }
}
