/* ==========================================================================
   ConecteMapas - PrintAtlasEngine
   Responsabilidade Única: coordenador do Gerador de Atlas. Orquestra os
   módulos SRP (Config, Coverage, Framing, Expressions, Exporter) e sincroniza
   a interface (PrintAtlasBar, PrintSideToolbox, PrintAtlasPanel).
   ========================================================================== */

import { PrintAtlasConfig } from './PrintAtlasConfig.js';
import { PrintAtlasCoverage } from './PrintAtlasCoverage.js';
import { PrintAtlasFraming } from './PrintAtlasFraming.js';
import { PrintAtlasExpressions } from './PrintAtlasExpressions.js';
import { PrintAtlasExporter } from './PrintAtlasExporter.js';
import { PrintAtlasBar } from './PrintAtlasBar.js';
import { PrintAtlasPanel } from './PrintAtlasPanel.js';
import { PrintSideToolbox } from './PrintSideToolbox.js';

export class PrintAtlasEngine {
  constructor(composer) {
    this.composer = composer;
    this.config = PrintAtlasConfig.normalize();
    this.enabled = false;
    this.currentIndex = 0;
    this._savedMapStates = null;
    this._exportingSession = false;
    this._exportAbort = null;
    this.exportProgress = null;
    this.isApplying = false;
  }

  get layerId() {
    return this.config.layerId;
  }

  set layerId(val) {
    this.config = PrintAtlasConfig.normalize({ ...this.config, layerId: typeof val === 'string' ? val : '' });
  }

  get marginPct() {
    return this.config.marginPct;
  }

  set marginPct(val) {
    this.config = PrintAtlasConfig.normalize({ ...this.config, marginPct: val });
  }

  get mapItemId() {
    return this.config.mapItemId;
  }

  set mapItemId(val) {
    this.config = PrintAtlasConfig.normalize({ ...this.config, mapItemId: typeof val === 'string' ? val : '' });
  }

  get isExporting() {
    return Boolean(this._exportingSession);
  }

  /** Ativo na tela ou temporariamente durante a exportação em lote */
  isActive() {
    return Boolean(this.enabled || this._exportingSession);
  }

  /** Alias estático preservado para compatibilidade com chamadores e testes */
  static computeFeatureBounds(feature) {
    return PrintAtlasFraming.computeFeatureBounds(feature);
  }

  /** Lista filtrada e ordenada das feições da camada de cobertura */
  getCoverageFeatures() {
    return PrintAtlasCoverage.selectFeatures(this.composer.features || [], this.config);
  }

  /** Feição ativa do Atlas (funciona também durante exportação com Atlas desligado) */
  getCurrentFeature() {
    if (!this.isActive()) return null;
    const features = this.getCoverageFeatures();
    if (!features.length) return null;
    const idx = PrintAtlasCoverage.clampIndex(this.currentIndex, features.length);
    return features[idx] || null;
  }

  _captureMapStates() {
    if (this._savedMapStates) return;
    this._savedMapStates = PrintAtlasFraming.captureMapStates(this.composer.items);
  }

  _restoreMapStates() {
    if (!this._savedMapStates) return;
    PrintAtlasFraming.restoreMapStates(this.composer.items, this._savedMapStates, this.composer.leafletMaps);
    this._savedMapStates = null;
  }

  /** Configuração serializada para persistir junto da prancha */
  getPersistedConfig() {
    return PrintAtlasConfig.serialize(this.config);
  }

  /**
   * Retorna `items` com o enquadramento original restaurado caso o Atlas esteja
   * ativo, impedindo que o zoom temporário seja gravado na prancha.
   */
  getCleanItemsForSave(items = []) {
    if (!this._savedMapStates) return items;
    return PrintAtlasFraming.applySavedStatesToClone(items, this._savedMapStates);
  }

  /** Carrega a configuração salva da prancha ativa (desligando o Atlas com segurança antes) */
  loadFromSheet(sheet) {
    if (this.enabled) {
      this._restoreMapStates();
      this.enabled = false;
    }
    this.config = PrintAtlasConfig.normalize(sheet?.atlasConfig);
    this.currentIndex = 0;
    this.exportProgress = null;
    this.updateAtlasUI();
  }

  /** Atualiza um ou mais campos da configuração do Atlas */
  setConfig(patch = {}, { persist = true, resetIndex = false } = {}) {
    const prevLayerId = this.config.layerId;
    this.config = PrintAtlasConfig.normalize({ ...this.config, ...patch });
    if (resetIndex || this.config.layerId !== prevLayerId) {
      this.currentIndex = 0;
    }
    const total = this.getCoverageFeatures().length;
    this.currentIndex = PrintAtlasCoverage.clampIndex(this.currentIndex, total);

    if (persist) {
      this.composer.sheetsManager?.saveAtlasConfig?.(this.getPersistedConfig());
    }

    if (this.enabled) {
      if (total > 0) this.applyCurrentFeature();
      else {
        this.composer.redrawMapVectors?.();
        this.refreshComposerVisuals();
      }
    }
    this.updateAtlasUI();
  }

  /** Ativa ou desativa o gerador de Atlas */
  setEnabled(enabled) {
    const next = Boolean(enabled);
    const wasEnabled = this.enabled;
    this.enabled = next;

    if (this.enabled) {
      if (!wasEnabled) {
        this._captureMapStates();
      }
      if (!this.config.layerId) {
        const autoLayer = PrintAtlasCoverage.defaultLayerId(this.composer.layers, this.composer.features);
        if (autoLayer) {
          this.config = PrintAtlasConfig.normalize({ ...this.config, layerId: autoLayer });
        }
      }
      const total = this.getCoverageFeatures().length;
      this.currentIndex = PrintAtlasCoverage.clampIndex(0, total);
      if (total > 0) this.applyCurrentFeature();
      else this.refreshComposerVisuals();
    } else {
      this._restoreMapStates();
      const mapItem = PrintAtlasFraming.resolveTargetMapItem(this.composer.items, this.config.mapItemId);
      if (mapItem) this.composer.mapRefreshers?.get(mapItem.id)?.();
      this.composer.updateInsetMapExtent?.();
      this.composer.redrawMapVectors?.();
      this.refreshComposerVisuals();
    }

    this.updateAtlasUI();
  }

  /** Desativa o Atlas, restaura enquadramento original e limpa a camada selecionada */
  reset() {
    this.setEnabled(false);
    this.config = PrintAtlasConfig.normalize();
    this.currentIndex = 0;
    this.updateAtlasUI();
  }

  setLayerId(layerId) {
    this.setConfig({ layerId: typeof layerId === 'string' ? layerId : '' }, { resetIndex: true });
  }

  setMarginPct(pct) {
    this.setConfig({ marginPct: pct });
  }

  next() {
    const features = this.getCoverageFeatures();
    if (!features.length) return;
    if (this.currentIndex < features.length - 1) {
      this.currentIndex++;
      this.applyCurrentFeature();
      this.updateAtlasUI();
    }
  }

  prev() {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this.applyCurrentFeature();
      this.updateAtlasUI();
    }
  }

  goTo(index) {
    const features = this.getCoverageFeatures();
    if (!features.length) return;
    this.currentIndex = PrintAtlasCoverage.clampIndex(index, features.length);
    this.applyCurrentFeature();
    this.updateAtlasUI();
  }

  goToFeatureId(featureId) {
    const features = this.getCoverageFeatures();
    const idx = features.findIndex((f) => String(f.id) === String(featureId));
    if (idx >= 0) this.goTo(idx);
  }

  /**
   * Contexto de destaque/isolamento da feição ativa para o PrintViewResolver.
   * Vale tanto na prévia da tela quanto na exportação do PDF/PNG.
   */
  highlightContextFor(mapItemId) {
    if (!this.isActive() || this.config.highlightMode === 'none') return null;
    const target = PrintAtlasFraming.resolveTargetMapItem(this.composer.items, this.config.mapItemId);
    if (!target || target.id !== mapItemId) return null;
    const feat = this.getCurrentFeature();
    if (!feat) return null;
    return {
      featureId: String(feat.id),
      layerId: String(this.config.layerId),
      mode: this.config.highlightMode
    };
  }

  /**
   * Enquadra o mapa alvo na feição ativa e sincroniza todos os dependentes
   * (barra de escala, grade, inset map, vetores destacados, textos e carimbo).
   */
  applyCurrentFeature() {
    const feat = this.getCurrentFeature();
    if (!feat) return;

    const mapItem = PrintAtlasFraming.resolveTargetMapItem(this.composer.items, this.config.mapItemId);
    if (!mapItem) return;

    const leafletMap = this.composer.leafletMaps?.get(mapItem.id);
    if (!leafletMap) return;

    this.isApplying = true;
    try {
      const framed = PrintAtlasFraming.frameMapForFeature(leafletMap, mapItem, feat, this.config);
      if (!framed) return;

      // Sincroniza todas as barras de escala com a nova escala do mapa
      (this.composer.items || []).forEach((it) => {
        if (it.type === 'scale_bar') {
          it.scale = mapItem.scale;
        }
      });

      this.composer.mapRefreshers?.get(mapItem.id)?.();
      this.composer.updateInsetMapExtent?.();
      this.composer.redrawMapVectors?.(mapItem.id);
      this.refreshComposerVisuals();
    } finally {
      this.isApplying = false;
    }
  }

  /**
   * Atualiza textos, carimbo, barras de escala e tabela de vértices na prancheta.
   */
  refreshComposerVisuals() {
    this.composer.layoutItemsDOM?.();
    this.composer.refreshLegends?.();
    this.composer.updatePropertiesPanel?.();

    const dynamicTypes = new Set(['label', 'text_block', 'title_block', 'table_vertices', 'scale_bar']);
    (this.composer.items || []).forEach((it) => {
      if (dynamicTypes.has(it.type)) {
        this.composer.refreshItemContent?.(it);
      }
    });
  }

  /** Avalia expressões dinâmicas usando o contexto atual do Atlas */
  evaluateExpressions(text) {
    const features = this.getCoverageFeatures();
    const feat = this.getCurrentFeature();
    const curSheet = this.composer.sheetsManager?.getCurrentSheet?.();
    const mapItem = PrintAtlasFraming.resolveTargetMapItem(this.composer.items, this.config.mapItemId);
    const layerName = feat
      ? ((this.composer.layers || []).find((l) => l.id === feat.layerId)?.name || '')
      : '';

    return PrintAtlasExpressions.evaluate(text, {
      feature: feat,
      index: this.currentIndex,
      total: features.length,
      projectName: this.composer.projectName || 'Projeto',
      sheetName: curSheet?.name || 'Prancha',
      mapScale: mapItem?.scale,
      layerName
    });
  }

  /** Exporta todo o Atlas em PDF multipáginas (delegado ao PrintAtlasExporter) */
  exportAtlasPDF(dpi = 300, opts = {}) {
    return PrintAtlasExporter.exportPDF(this, { dpi, ...opts });
  }

  /** Solicita cancelamento imediato da exportação em andamento */
  cancelExport() {
    this._exportAbort?.abort();
  }

  setExportProgress(progress) {
    this.exportProgress = progress;
    this.updateAtlasUI();
  }

  /** Atualiza barra superior, paleta lateral e painel de propriedades do Atlas */
  updateAtlasUI() {
    if (typeof document === 'undefined') return;
    PrintAtlasBar.sync(this.composer);
    PrintSideToolbox.updateAtlas(this.enabled);
    PrintAtlasPanel.sync(document.getElementById('print-atlas-props-panel'), this.composer);
  }
}
