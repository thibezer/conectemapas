/* ==========================================================================
   ConecteMapas - UrbanToolController (Experimental)
   Orquestra a aba Experimental da ribbon, o painel flutuante UrbanToolPanel,
   os modos de desenho urbano no mapa e a persistência em lote via UrbanGenerator.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { computeExperimentalState } from '../components/ExperimentalRibbon.js';
import { UrbanGenerator } from '../services/UrbanGenerator.js';
import { SelectionStyleController } from './SelectionStyleController.js';
import { ShortcutsController } from './ShortcutsController.js';
import { FeatureSyncController } from './FeatureSyncController.js';

const MODE_TO_MAP_TOOL = {
  block: 'polygon',
  street: 'line',
  sign: 'point',
  crosswalk: 'line'
};

const MODE_TO_LAYER_KEY = {
  block: 'blocks',
  street: 'streets',
  sign: 'signage',
  crosswalk: 'signage'
};

export class UrbanToolController {
  static getContext(app) {
    const selected = SelectionStyleController.getSelectedFeatures(app) || [];
    const hasPolygonSelected = selected.some(f => f.type === 'Polygon' && !FeatureSyncController.isFeatureLocked(app, f.id));
    const hasLineSelected = selected.some(f => f.type === 'LineString' && !FeatureSyncController.isFeatureLocked(app, f.id));
    const readOnly = typeof document !== 'undefined' && document.body?.classList?.contains('cm-readonly');
    return {
      panelOpen: !!app.urbanPanel?.isOpen,
      activeMode: app._urbanMode || null,
      hasPolygonSelected,
      hasLineSelected,
      readOnly
    };
  }

  static sync(app) {
    const state = computeExperimentalState(this.getContext(app));
    app.headerBar?.syncItems?.(state);
    app.urbanPanel?.refresh?.();
  }

  static ensureLayers(app, notify = true) {
    const { layers, added } = UrbanGenerator.ensureUrbanLayers(app.layers);
    if (added.length > 0) {
      app.layers = layers;
      app.saveMetadata?.(true);
      app.refreshMapAndTable?.(true);
      if (notify) {
        UIToast.notificar({
          tipo: 'sucesso',
          titulo: 'Camadas Urbanas Criadas',
          mensagem: `${added.length} camada(s) adicionada(s): ${added.map(l => l.name).join(', ')}.`,
          duracao: 3500
        });
      }
    } else if (notify) {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Camadas Urbanas',
        mensagem: 'As camadas Quadras, Lotes, Sistema Viário e Sinalização já existem no projeto.',
        duracao: 2500
      });
    }
    return {
      blocks: UrbanGenerator.resolveLayerId(app.layers, 'blocks'),
      lots: UrbanGenerator.resolveLayerId(app.layers, 'lots'),
      streets: UrbanGenerator.resolveLayerId(app.layers, 'streets'),
      signage: UrbanGenerator.resolveLayerId(app.layers, 'signage')
    };
  }

  static clearMode(app) {
    if (!app._urbanMode) return;
    app._urbanMode = null;
    this.sync(app);
  }

  static setMode(app, mode) {
    const next = app._urbanMode === mode ? null : mode;
    app._urbanMode = next;
    if (next && MODE_TO_MAP_TOOL[next]) {
      const layerIds = this.ensureLayers(app, false);
      const targetLayerId = layerIds[MODE_TO_LAYER_KEY[next]];
      const targetLayer = (app.layers || []).find(l => l.id === targetLayerId);
      if (targetLayer) {
        if (targetLayer.locked) targetLayer.locked = false;
        app.mapEngine?.setActiveDrawingLayer?.(targetLayer);
      }
      app._settingUrbanTool = true;
      app.setDrawingTool?.(MODE_TO_MAP_TOOL[next]);
      app._settingUrbanTool = false;
      if (app.mapEngine && app.mapEngine.activeTool !== MODE_TO_MAP_TOOL[next]) {
        app._urbanMode = null;
      }
    } else {
      app._settingUrbanTool = true;
      app.setDrawingTool?.('select');
      app._settingUrbanTool = false;
    }
    this.sync(app);
  }

  static clearModeIfExternalTool(app, tool) {
    if (app._settingUrbanTool || !app._urbanMode) return;
    // Ignora 'select' intermediário disparado por CanvasMapEngine._handleKitCreated antes de onFeatureCreated
    if (tool === 'select') return;
    if (tool !== MODE_TO_MAP_TOOL[app._urbanMode]) {
      app._urbanMode = null;
    }
  }

  static run(app, id) {
    if (id === 'exp-toggle-panel') {
      app.urbanPanel?.toggle();
      this.sync(app);
      return;
    }
    if (id === 'exp-ensure-layers') {
      this.ensureLayers(app, true);
      return;
    }
    const act = id.replace(/^exp-/, '');
    this.handleAction(app, act, app.urbanPanel?.getParams?.() || {});
  }

  static handleAction(app, act, params = {}) {
    switch (act) {
      case 'draw-block':
        if (app.urbanPanel) app.urbanPanel.activeTab = 'lotes';
        this.setMode(app, 'block');
        break;
      case 'draw-street':
        if (app.urbanPanel) app.urbanPanel.activeTab = 'ruas';
        this.setMode(app, 'street');
        break;
      case 'place-sign':
        if (app.urbanPanel) app.urbanPanel.activeTab = 'sinal';
        this.setMode(app, 'sign');
        break;
      case 'place-crosswalk':
        if (app.urbanPanel) app.urbanPanel.activeTab = 'sinal';
        this.setMode(app, 'crosswalk');
        break;
      case 'subdivide-lots':
        this.subdivideSelectedBlocks(app, params);
        break;
      case 'convert-street':
        this.convertSelectedLinesToStreets(app, params);
        break;
      default:
        break;
    }
  }

  static subdivideSelectedBlocks(app, params = {}) {
    const selected = (SelectionStyleController.getSelectedFeatures(app) || [])
      .filter(f => f.type === 'Polygon' && !FeatureSyncController.isFeatureLocked(app, f.id));

    if (selected.length === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Subdividir em Lotes',
        mensagem: 'Selecione pelo menos um polígono de quadra/gleba no mapa.',
        duracao: 3500
      });
      return;
    }

    const layerIds = this.ensureLayers(app, false);
    const created = [];
    let startNum = Math.max(1, Number(params.startNumber) || 1);

    for (const poly of selected) {
      const lots = UrbanGenerator.subdivideBlockToLots(poly, {
        mode: params.lotMode || 'frontage',
        frontageMeters: params.frontageMeters ?? 12,
        lotCount: params.lotCount ?? 8,
        targetAreaM2: params.targetAreaM2 ?? 300,
        doubleFront: params.doubleFront !== false,
        orientation: params.orientationValue ?? 'auto',
        blockCode: params.blockCode || 'Q-01',
        prefix: params.lotPrefix || 'Lote',
        startNumber: startNum,
        layerId: layerIds.lots
      });
      startNum += lots.length;
      created.push(...lots);
    }

    if (created.length === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Nenhum lote gerado',
        mensagem: 'A área selecionada é pequena demais para os parâmetros informados.',
        duracao: 3500
      });
      return;
    }

    this._commitCreatedFeatures(app, created, 'Subdividir Quadra em Lotes', `${created.length} lote(s) gerado(s) na camada Lotes.`);
  }

  static convertSelectedLinesToStreets(app, params = {}) {
    const selected = (SelectionStyleController.getSelectedFeatures(app) || [])
      .filter(f => f.type === 'LineString' && !FeatureSyncController.isFeatureLocked(app, f.id));

    if (selected.length === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Converter Eixo em Rua',
        mensagem: 'Selecione uma ou mais linhas no mapa para gerar o sistema viário.',
        duracao: 3500
      });
      return;
    }

    const layerIds = this.ensureLayers(app, false);
    const created = [];
    selected.forEach((line, idx) => {
      const name = selected.length > 1
        ? `${params.streetName || 'Rua Projetada'} ${idx + 1}`
        : (params.streetName || line.name || 'Rua Projetada');
      created.push(...UrbanGenerator.generateStreetFromAxis(line.coordinates, {
        streetName: name,
        roadWidth: params.roadWidth ?? 9,
        sidewalkWidth: params.sidewalkWidth ?? 2.5,
        includeCenterline: params.includeCenterline !== false,
        streetsLayerId: layerIds.streets,
        signageLayerId: layerIds.signage
      }));
    });

    if (created.length > 0) {
      this._commitCreatedFeatures(app, created, 'Gerar Sistema Viário', `${selected.length} rua(s) gerada(s) com pista e calçadas.`);
    }
  }

  /**
   * Intercepta feição recém-desenhada no mapa quando um modo experimental está ativo.
   * @returns {boolean} true se o controlador consumiu o desenho
   */
  static handleDrawing(app, rawFeature) {
    const mode = app._urbanMode;
    if (!mode || !rawFeature) return false;

    const params = app.urbanPanel?.getParams?.() || {};
    const layerIds = this.ensureLayers(app, false);

    if (mode === 'block' && rawFeature.type === 'Polygon') {
      const block = UrbanGenerator.formatAsBlock(rawFeature, {
        blockCode: params.blockCode || 'Q-01',
        layerId: layerIds.blocks
      });
      if (block) {
        this._commitCreatedFeatures(app, [block], 'Criar Quadra', `Quadra ${params.blockCode || 'Q-01'} adicionada.`, { selectCreated: false });
      }
      return true;
    }

    if (mode === 'street' && rawFeature.type === 'LineString') {
      const created = UrbanGenerator.generateStreetFromAxis(rawFeature.coordinates, {
        streetName: params.streetName || 'Rua Projetada',
        roadWidth: params.roadWidth ?? 9,
        sidewalkWidth: params.sidewalkWidth ?? 2.5,
        includeCenterline: params.includeCenterline !== false,
        streetsLayerId: layerIds.streets,
        signageLayerId: layerIds.signage
      });
      if (created.length > 0) {
        this._commitCreatedFeatures(app, created, 'Traçar Rua', `${params.streetName || 'Rua'} criada com pista e calçadas.`, { selectCreated: false });
      }
      return true;
    }

    if (mode === 'sign' && rawFeature.type === 'Point') {
      const sign = UrbanGenerator.createTrafficSign(rawFeature.coordinates, {
        signType: params.signType || 'pare',
        detail: params.signDetail || '',
        rotation: params.signRotation ?? 0,
        layerId: layerIds.signage
      });
      if (sign) {
        this._commitCreatedFeatures(app, [sign], 'Inserir Sinalização', `Placa "${sign.name}" inserida.`, { selectCreated: false });
      }
      return true;
    }

    if (mode === 'crosswalk' && rawFeature.type === 'LineString') {
      const stripes = UrbanGenerator.createCrosswalk(rawFeature.coordinates, {
        crosswalkDepth: params.crosswalkDepth ?? 3.0,
        layerId: layerIds.signage
      });
      if (stripes.length > 0) {
        this._commitCreatedFeatures(app, stripes, 'Criar Faixa de Pedestres', `Faixa com ${stripes.length} barras gerada.`, { selectCreated: false });
      }
      return true;
    }

    return false;
  }

  static _commitCreatedFeatures(app, created, historyLabel, toastMsg, { selectCreated = true } = {}) {
    if (!created || created.length === 0) return;
    ShortcutsController.pushHistory(app, historyLabel);
    app.features.push(...created);
    if (typeof app.saveFeaturesBulk === 'function') {
      app.saveFeaturesBulk(created);
    } else {
      app.saveMetadata?.(true);
    }
    if (app.collabHub) {
      created.forEach(feat => app.collabHub.notifyFeatureCreated(feat));
      FeatureSyncController.recordAudit(app, `${historyLabel}: ${created.length} item(ns)`, 'Urbanismo');
    }
    app.refreshMapAndTable?.();
    if (selectCreated) {
      app.mapEngine?.selectFeatures?.(created.map(f => f.id));
    }
    this.sync(app);
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: historyLabel,
      mensagem: toastMsg,
      duracao: 3500
    });
  }
}
