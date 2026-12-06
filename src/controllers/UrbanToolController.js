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

/** Camadas urbanas que cada ação grava (para checar bloqueio/visibilidade). */
const MODE_LAYER_KEYS = {
  block: ['blocks'],
  street: ['streets', 'signage'],
  sign: ['signage'],
  crosswalk: ['signage'],
  subdivide: ['lots'],
  convert: ['streets', 'signage']
};

/** Camada ativa de desenho de cada modo. */
const MODE_ACTIVE_LAYER = { block: 'blocks', street: 'streets', sign: 'signage', crosswalk: 'signage' };

const isConvertibleLine = (f) =>
  f.type === 'LineString' && f.properties?.tipo_urbano !== 'sinalizacao_horizontal';

export class UrbanToolController {
  static getContext(app) {
    const selected = SelectionStyleController.getSelectedFeatures(app) || [];
    const hasPolygonSelected = selected.some(f => f.type === 'Polygon' && !FeatureSyncController.isFeatureLocked(app, f.id));
    const hasLineSelected = selected.some(f => isConvertibleLine(f) && !FeatureSyncController.isFeatureLocked(app, f.id));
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

  static isReadOnly() {
    return typeof document !== 'undefined' && !!document.body?.classList?.contains('cm-readonly');
  }

  /**
   * Garante as camadas urbanas, recusa se alguma estiver bloqueada e torna visíveis as ocultas
   * (senão o que for criado "some" do mapa).
   * @returns {Object|null} ids das camadas ou null se a ação deve ser abortada
   */
  static prepareLayers(app, actionKey) {
    const ids = this.ensureLayers(app, false);
    const layers = (MODE_LAYER_KEYS[actionKey] || [])
      .map(k => (app.layers || []).find(l => l.id === ids[k]))
      .filter(Boolean);
    const locked = layers.filter(l => l.locked);
    if (locked.length > 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Camada bloqueada',
        mensagem: `Desbloqueie a camada ${locked.map(l => `"${l.name}"`).join(', ')} para usar esta ferramenta.`,
        duracao: 4500
      });
      return null;
    }
    const hidden = layers.filter(l => l.visible === false);
    if (hidden.length > 0) {
      hidden.forEach(l => { l.visible = true; });
      app.saveMetadata?.(true);
      app.refreshMapAndTable?.(true);
    }
    return ids;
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
      const layerIds = this.prepareLayers(app, next);
      if (!layerIds) {
        app._urbanMode = null;
        this.sync(app);
        return;
      }
      const targetLayerId = layerIds[MODE_ACTIVE_LAYER[next]];
      const targetLayer = (app.layers || []).find(l => l.id === targetLayerId);
      if (targetLayer) app.mapEngine?.setActiveDrawingLayer?.(targetLayer);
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
    if (this.isReadOnly()) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Somente leitura',
        mensagem: 'Este projeto está em modo somente leitura; as ferramentas urbanas estão desativadas.',
        duracao: 3500
      });
      return;
    }
    switch (act) {
      case 'draw-block':
        app.urbanPanel?.setTab('lotes');
        this.setMode(app, 'block');
        break;
      case 'draw-street':
        app.urbanPanel?.setTab('ruas');
        this.setMode(app, 'street');
        break;
      case 'place-sign':
        app.urbanPanel?.setTab('sinal');
        this.setMode(app, 'sign');
        break;
      case 'place-crosswalk':
        app.urbanPanel?.setTab('sinal');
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

    const layerIds = this.prepareLayers(app, 'subdivide');
    if (!layerIds) return;
    const created = [];
    const startNum = Math.max(1, Number(params.startNumber) || 1);
    const baseCode = params.blockCode || 'Q-01';

    selected.forEach((poly, idx) => {
      // Quadra desenhada pela ferramenta já tem código próprio; várias seleções ganham códigos sequenciais
      const code = poly.properties?.quadra
        || (selected.length > 1 ? UrbanGenerator.incrementCode(baseCode, idx) : baseCode);
      const lots = UrbanGenerator.subdivideBlockToLots(poly, {
        mode: params.lotMode || 'frontage',
        frontageMeters: params.frontageMeters ?? 12,
        lotCount: params.lotCount ?? 8,
        targetAreaM2: params.targetAreaM2 ?? 300,
        doubleFront: params.doubleFront !== false,
        orientation: params.orientationValue ?? 'auto',
        blockCode: code,
        prefix: params.lotPrefix || 'Lote',
        startNumber: startNum,
        layerId: layerIds.lots
      });
      created.push(...lots);
    });

    if (created.length === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Nenhum lote gerado',
        mensagem: 'A área selecionada é pequena demais para os parâmetros informados (reduza a testada, a área alvo ou a quantidade).',
        duracao: 3500
      });
      return;
    }

    this._commitCreatedFeatures(app, created, 'Subdividir Quadra em Lotes', `${created.length} lote(s) gerado(s) na camada Lotes.`);
  }

  static convertSelectedLinesToStreets(app, params = {}) {
    const selected = (SelectionStyleController.getSelectedFeatures(app) || [])
      .filter(f => isConvertibleLine(f) && !FeatureSyncController.isFeatureLocked(app, f.id));

    if (selected.length === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Converter Eixo em Rua',
        mensagem: 'Selecione uma ou mais linhas (que não sejam sinalização) no mapa para gerar o sistema viário.',
        duracao: 3500
      });
      return;
    }

    const layerIds = this.prepareLayers(app, 'convert');
    if (!layerIds) return;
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

    if (created.length === 0) {
      this._warnNothingCreated('Converter Eixo em Rua', 'As linhas selecionadas são curtas ou degeneradas demais para gerar uma rua.');
      return;
    }
    this._commitCreatedFeatures(app, created, 'Gerar Sistema Viário', `${selected.length} rua(s) gerada(s) com pista e calçadas.`);
  }

  /**
   * Intercepta feição recém-desenhada no mapa quando um modo experimental está ativo.
   * @returns {boolean} true se o controlador consumiu o desenho
   */
  static handleDrawing(app, rawFeature) {
    const mode = app._urbanMode;
    if (!mode || !rawFeature) return false;

    const params = app.urbanPanel?.getParams?.() || {};
    const layerIds = this.prepareLayers(app, mode);
    if (!layerIds) return true;

    if (mode === 'block' && rawFeature.type === 'Polygon') {
      const code = params.blockCode || 'Q-01';
      const block = UrbanGenerator.formatAsBlock(rawFeature, { blockCode: code, layerId: layerIds.blocks });
      if (block) {
        this._commitCreatedFeatures(app, [block], 'Criar Quadra', `Quadra ${code} adicionada.`, { selectCreated: false });
        app.urbanPanel?.setParam('blockCode', UrbanGenerator.incrementCode(code));
      } else {
        this._warnNothingCreated('Criar Quadra', 'Não foi possível criar a quadra com este desenho.');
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
        const name = params.streetName || 'Rua Projetada';
        this._commitCreatedFeatures(app, created, 'Traçar Rua', `${name} criada com pista e calçadas.`, { selectCreated: false });
        app.urbanPanel?.setParam('streetName', UrbanGenerator.incrementCode(name));
      } else {
        this._warnNothingCreated('Traçar Rua', 'O eixo é curto demais. Trace uma linha com pelo menos dois pontos distintos.');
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
      } else {
        this._warnNothingCreated('Inserir Sinalização', 'Posição inválida para a placa.');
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
      } else {
        this._warnNothingCreated('Criar Faixa de Pedestres', 'A linha precisa ter pelo menos 1 m de largura, atravessando a rua.');
      }
      return true;
    }

    return false;
  }

  static _warnNothingCreated(titulo, mensagem) {
    UIToast.notificar({ tipo: 'alerta', titulo, mensagem, duracao: 3500 });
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
