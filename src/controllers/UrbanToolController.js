/* ==========================================================================
   ConecteMapas - UrbanToolController (Experimental)
   Orquestra a aba Experimental da ribbon, os padrões de criação (aba Inspeção),
   os modos de desenho urbano no mapa e a persistência em lote via UrbanGenerator.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { computeExperimentalState } from '../components/ExperimentalRibbon.js';
import { UrbanGenerator, VEGETATION_CATALOG, VEGETATION_DIAMETER_RANGE, makeId, readGroup, tagGroup } from '../services/UrbanGenerator.js';
import { isKitBlockType, nearestCrosswalkDepth, streetAxisLook } from '../services/UrbanBlocks.js';
import { UrbanParametricSync } from '../services/UrbanParametricSync.js';
import { detectBlocks } from '../services/UrbanBlockDetector.js';
import { FeatureGeometryUtils } from '../services/MapEngine/FeatureGeometryUtils.js';
import { SelectionStyleController } from './SelectionStyleController.js';
import { ShortcutsController } from './ShortcutsController.js';
import { FeatureSyncController } from './FeatureSyncController.js';
import { RoadNetworkController } from './RoadNetworkController.js';
import { streetMasters } from '../services/UrbanRoadNetwork.js';
import { CORNER_DEFAULTS } from '../services/UrbanInspectorFields.js';

const MODE_TO_MAP_TOOL = {
  block: 'polygon',
  street: 'line',
  sign: 'point',
  crosswalk: 'line',
  raised_crosswalk: 'line',
  crossing_reduction: 'line',
  plant: 'point',
  corner: 'point'
};

/** Camadas urbanas que cada ação grava (para checar bloqueio/visibilidade). */
const MODE_LAYER_KEYS = {
  block: ['blocks'],
  street: ['streets', 'signage'],
  sign: ['signage'],
  crosswalk: ['signage'],
  raised_crosswalk: ['signage'],
  crossing_reduction: ['signage'],
  plant: ['vegetation'],
  corner: ['streets'],
  subdivide: ['lots'],
  convert: ['streets', 'signage']
};

/** Camada ativa de desenho de cada modo. */
const MODE_ACTIVE_LAYER = {
  block: 'blocks', street: 'streets', sign: 'signage', crosswalk: 'signage',
  raised_crosswalk: 'signage', crossing_reduction: 'signage', plant: 'vegetation', corner: 'streets'
};

/** Membro derivado de um grupo (pista, calçada, barra, lote): só o mestre se edita por parâmetros. */
const isDerived = (f) => {
  const g = readGroup(f);
  return !!g && g.papel !== 'mestre';
};

const isConvertibleLine = (f) =>
  f.type === 'LineString' && f.properties?.tipo_urbano !== 'sinalizacao_horizontal' && !readGroup(f);

const ringCentroid = (ring) => {
  let la = 0;
  let ln = 0;
  for (const p of ring) { la += p[0]; ln += p[1]; }
  return [la / ring.length, ln / ring.length];
};

const pointInRing = ([la, ln], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ai, bi] = ring[i];
    const [aj, bj] = ring[j];
    if ((bi > ln) !== (bj > ln) && la < ((aj - ai) * (ln - bi)) / (bj - bi) + ai) inside = !inside;
  }
  return inside;
};

const outerRingOf = (f) => {
  const c = f.coordinates;
  if (!Array.isArray(c) || c.length === 0) return null;
  if (typeof c[0][0] === 'number') return c;
  if (typeof c[0][0][0] === 'number') return c[0];
  return c[0]?.[0] || null;
};

const sameRing = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
  && a.every((p, i) => Math.abs(p[0] - b[i][0]) < 1e-9 && Math.abs(p[1] - b[i][1]) < 1e-9);

export class UrbanToolController {
  /** Parâmetros do ajuste de esquina (editados na aba Inspeção). */
  static cornerParams(app) {
    if (!app._urbanCorner) app._urbanCorner = { ...CORNER_DEFAULTS };
    return app._urbanCorner;
  }

  static setCornerParam(app, key, value) {
    if (!['cornerTarget', 'cornerRadius', 'cornerShape'].includes(key)) return;
    this.cornerParams(app)[key] = value;
  }

  /** Estado da rede viária para a aba Inspeção. */
  static networkState(app) {
    return {
      hasStreets: streetMasters(app.features).length > 0,
      config: RoadNetworkController.config(app),
      activeMode: app._urbanMode || null,
      corner: this.cornerParams(app)
    };
  }

  static getContext(app) {
    const selected = SelectionStyleController.getSelectedFeatures(app) || [];
    const hasPolygonSelected = selected.some(f => f.type === 'Polygon' && !isDerived(f) && !FeatureSyncController.isFeatureLocked(app, f.id));
    const hasLineSelected = selected.some(f => isConvertibleLine(f) && !FeatureSyncController.isFeatureLocked(app, f.id));
    const readOnly = typeof document !== 'undefined' && document.body?.classList?.contains('cm-readonly');
    return {
      activeMode: app._urbanMode || null,
      hasPolygonSelected,
      hasLineSelected,
      readOnly,
      selection: UrbanParametricSync.selectionInfo(app, selected),
      network: {
        hasStreets: streetMasters(app.features).length > 0,
        config: RoadNetworkController.config(app)
      }
    };
  }

  /** Edição de um parâmetro na aba Propriedades: regera o grupo inteiro (um passo de histórico). */
  static applyProperty(app, groupId, path, value) {
    if (this.isReadOnly()) return;
    const master = UrbanParametricSync.findMaster(app.features, groupId);
    if (!master) return;
    if (isKitBlockType(readGroup(master)?.tipo)) {
      this._editKitBlock(app, master, { [path]: this._kitParamValue(path, value) }, `Editar "${master.name}"`);
      return;
    }
    const res = UrbanParametricSync.regenerate(app, master.id, { [path]: value }, { label: `Editar "${master.name}"` });
    if (res) {
      app.layerPanel?.refreshSelectedFeature?.(master, { immediate: true });
      this.sync(app);
    }
  }

  /**
   * Inverte o sentido do eixo da rua e troca ciclovia esquerda/direita: o desenho não muda (cada ciclovia continua
   * no mesmo lado físico), só o sentido do traçado, que define "esquerda" e "direita".
   */
  static reverseStreet(app, groupId) {
    if (this.isReadOnly() || !groupId) return false;
    const master = UrbanParametricSync.findMaster(app.features, groupId);
    const info = readGroup(master);
    if (!master || info?.tipo !== 'rua' || !Array.isArray(master.coordinates)) return false;
    const p = info.params || {};
    const coords = master.coordinates.map(c => [c[0], c[1]]).reverse();
    return this._editKitBlock(
      app, master,
      { bikeLeft: Number(p.bikeRight) || 0, bikeRight: Number(p.bikeLeft) || 0 },
      `Inverter sentido de "${master.name}"`,
      { tipo: 'LineString', coordenadas: coords }
    );
  }

  /** Valor de parâmetro de bloco do kit no tipo que o kit espera (o painel entrega texto). */
  static _kitParamValue(path, value) {
    if (path === 'crosswalkDepth') return nearestCrosswalkDepth(value);
    if (['roadWidth', 'sidewalkWidth', 'bikeLeft', 'bikeRight', 'dashLength', 'dashGap', 'lineWidth', 'noPassLength',
      'larguraRampa', 'compRampa', 'abaLateral', 'larguraCalcada',
      'compPlato', 'compDirecional'].includes(path)) return Number(value);
    if (path === 'includeCenterline' || path === 'noPassDouble' || path === 'inverterLado') return value === true || value === 'true';
    if (path === 'incluirTatil') return (value === true || value === 'true' || value === 'sim') ? 'sim' : 'nao';
    if (path === 'streetName') return String(value ?? '').trim() || 'Rua Projetada';
    return value;
  }

  /** Alça de escala do mapa: o raio arrastado (m) vira o diâmetro da copa e o grupo é regerado. */
  static applyScale(app, feature, radiusMeters) {
    if (this.isReadOnly()) return;
    const info = readGroup(feature);
    if (!info || info.tipo !== 'vegetacao') return;
    const master = UrbanParametricSync.findMaster(app.features, info.groupId);
    if (!master) return;
    if (this._editKitBlock(app, master, { diameter: Number(radiusMeters) * 2 }, `Escalar "${master.name}"`)) {
      // mantém a planta selecionada: a alça continua ali para ajustar de novo
      app.mapEngine?.selectFeatures?.(UrbanParametricSync.members(app.features, info.groupId).map(f => f.id));
    }
  }

  /** Bloco do kit: o kit regera; o app só pede (um passo de histórico) e persiste o que voltar em `persistBlock`. */
  static _editKitBlock(app, master, params, label, guide = null) {
    const info = readGroup(master);
    ShortcutsController.pushHistory(app, label);
    const r = app.mapEngine?.editBlock?.(info.groupId, { params, ...(guide ? { guide } : {}) });
    if (!r?.ok) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Bloco', mensagem: `Não foi possível alterar "${master.name}": ${r?.detalhe || r?.motivo || 'bloco não registrado'}.`, duracao: 4000 });
      return false;
    }
    const fresh = UrbanParametricSync.findMaster(app.features, info.groupId) || master;
    app.layerPanel?.refreshSelectedFeature?.(fresh, { immediate: true });
    this.sync(app);
    return true;
  }

  /** Move a guia de um bloco do kit (ex.: alça central no meio-fio) gravando 1 passo no histórico. */
  static moveBlock(app, groupId, guide) {
    if (this.isReadOnly() || !groupId || !guide) return;
    const master = UrbanParametricSync.findMaster(app.features, groupId);
    if (!master || master.locked) return;
    this._editKitBlock(app, master, undefined, `Mover ${master.name || 'bloco'}`, guide);
  }

  /**
   * O kit criou, regerou ou explodiu um bloco: grava no app o que mudou (mestre e membros), em lote.
   * @param {{type:string, groupId:string, features:Object[], removedIds:string[]}} change
   */
  static persistBlock(app, { features = [], removedIds = [] } = {}) {
    // Rua mudou (eixo, largura, nova, migrada): a rede viária é refeita logo depois de gravar
    if (RoadNetworkController.touchesStreets(features)) RoadNetworkController.schedule(app);
    const existing = new Map((app.features || []).map(f => [f.id, f]));
    const created = [];
    const updated = [];
    for (const feat of features) {
      const prev = existing.get(feat.id);
      this._decorateBlockFeature(app, feat, prev);
      if (!prev) created.push(feat);
      else if (!this._sameFeature(prev, feat)) updated.push(feat);
    }
    const removed = removedIds.filter(id => existing.has(id));
    if (created.length === 0 && updated.length === 0 && removed.length === 0) return;
    UrbanParametricSync.apply(app, { updated, created, removedIds: removed });
    this.sync(app);
  }

  static _sameFeature(a, b) {
    const sig = (f) => JSON.stringify([f.coordinates, f.name, f.layerId, f.style, f.properties, f.color, f.category]);
    return sig(a) === sig(b);
  }

  /** Campos do mestre que o kit não conhece (nome e cor da espécie) acompanham os parâmetros. */
  static _decorateBlockFeature(app, feat, prev) {
    const g = readGroup(feat);
    if (!g || g.papel !== 'mestre') return;
    if (g.tipo === 'rua') {
      this._decorateStreetAxis(app, feat, prev, g);
      return;
    }
    if (g.tipo !== 'vegetacao') return;
    const type = VEGETATION_CATALOG[g.params?.plantType] ? g.params.plantType : 'arvore_copa';
    const spec = VEGETATION_CATALOG[type];
    const prevLabel = VEGETATION_CATALOG[prev?.properties?.especie]?.label;
    if (!prev || feat.name === prevLabel || !feat.name) feat.name = spec.label;
    feat.color = spec.color;
    const d = Number(g.params?.diameter);
    feat.properties = {
      ...feat.properties,
      especie: type,
      ...(Number.isFinite(d) ? { diametro_copa_m: `${d.toFixed(1)} m` } : {})
    };
  }

  /**
   * Eixo da rua (mestre): o kit não conhece o nome do eixo nem a aparência que depende de "eixo tracejado".
   * Nome automático acompanha o nome da via (nome editado à mão é mantido); o estilo troca só quando a opção muda.
   * A camada do eixo NÃO muda depois de criada: mover o mestre de camada pelo motor faz o kit apagar os membros do bloco.
   */
  static _decorateStreetAxis(app, feat, prev, g) {
    const p = g.params || {};
    const name = String(p.streetName ?? '').trim() || 'Rua Projetada';
    const include = p.includeCenterline !== false;
    const prevParams = prev ? readGroup(prev)?.params : null;
    const prevAuto = prev?.properties?.nome_via ? `Eixo · ${prev.properties.nome_via}` : null;
    if (!prev || !feat.name || feat.name === prevAuto) feat.name = `Eixo · ${name}`;
    feat.properties = { ...feat.properties, nome_via: name };
    const needsUpgrade = !prev || !prevParams || Number(prev.properties?.grupo_versao || 0) < 6
      || prev.style?.directionArrows !== true || !prev.style?.labelField;
    const changed = needsUpgrade || (prevParams.includeCenterline !== false) !== include;
    if (changed) {
      const look = streetAxisLook(include);
      const keepUserLabel = !!prev?.style?.labelField && prev.style.showLabel === false;
      feat.category = look.category;
      feat.color = look.color;
      feat.style = { ...(feat.style || {}), ...look.app, ...(keepUserLabel ? { showLabel: false } : {}) };
      feat.properties.subtipo = look.subtipo;
    }
  }

  /** Insere um bloco do kit na camada e devolve o resultado do kit (o app persiste via `persistBlock`). */
  static _insertKitBlock(app, type, historyLabel, opts) {
    ShortcutsController.pushHistory(app, historyLabel);
    const r = app.mapEngine?.insertBlock?.(type, opts);
    if (r?.ok && app.collabHub) FeatureSyncController.recordAudit(app, `${historyLabel}: bloco ${type}`, 'Urbanismo');
    return r;
  }

  static sync(app) {
    const state = computeExperimentalState(this.getContext(app));
    app.headerBar?.syncItems?.(state);
    app.layerPanel?.refreshInspector?.();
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
        mensagem: 'As camadas Quadras, Lotes, Sistema Viário, Sinalização e Vegetação já existem no projeto.',
        duracao: 2500
      });
    }
    return {
      blocks: UrbanGenerator.resolveLayerId(app.layers, 'blocks'),
      lots: UrbanGenerator.resolveLayerId(app.layers, 'lots'),
      streets: UrbanGenerator.resolveLayerId(app.layers, 'streets'),
      signage: UrbanGenerator.resolveLayerId(app.layers, 'signage'),
      vegetation: UrbanGenerator.resolveLayerId(app.layers, 'vegetation')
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
    if (next && !app.layerPanel?.selectedFeature) app.layerPanel?.showInspectorTab?.();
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
    if (id === 'exp-ensure-layers') {
      this.ensureLayers(app, true);
      return;
    }
    const act = id.replace(/^exp-/, '');
    this.handleAction(app, act, app.urbanParams?.getParams?.() || {});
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
        this.setMode(app, 'block');
        break;
      case 'draw-street':
        this.setMode(app, 'street');
        break;
      case 'place-sign':
        this.setMode(app, 'sign');
        break;
      case 'place-crosswalk':
        this.setMode(app, 'crosswalk');
        break;
      case 'place-raised-crosswalk':
        this.setMode(app, 'raised_crosswalk');
        break;
      case 'place-crossing-reduction':
        this.setMode(app, 'crossing_reduction');
        break;
      case 'place-plant':
        this.setMode(app, 'plant');
        break;
      case 'subdivide-lots':
        this.subdivideSelectedBlocks(app, params);
        break;
      case 'detect-blocks':
        this.detectBlocks(app, params);
        break;
      case 'reverse-street':
        this.reverseStreet(app, this.getContext(app).selection?.groupId);
        break;
      case 'convert-street':
        this.convertSelectedLinesToStreets(app, params);
        break;
      case 'adjust-corner':
        this.setMode(app, 'corner');
        break;
      case 'set-network':
        if (['curbRadius', 'lotCorner', 'lotRadius', 'lotFollow', 'crosswalks', 'crosswalkWidth', 'stopLines'].includes(params.netKey)) {
          RoadNetworkController.setConfig(app, { [params.netKey]: params.netValue });
          this.sync(app);
        }
        break;
      case 'clear-corners':
        RoadNetworkController.clearAdjustments(app);
        this.sync(app);
        break;
      case 'rebuild-network': {
        const r = RoadNetworkController.rebuild(app, { force: true });
        UIToast.notificar(r.ok
          ? { tipo: 'sucesso', titulo: 'Rede viária', mensagem: 'Rede refeita a partir de todas as ruas.', duracao: 2500 }
          : { tipo: 'alerta', titulo: 'Rede viária', mensagem: `Não foi possível refazer a rede: ${r.reason || 'erro'}.`, duracao: 4000 });
        this.sync(app);
        break;
      }
      case 'freeze-network':
        this.clearMode(app);
        RoadNetworkController.freeze(app);
        this.sync(app);
        break;
      default:
        break;
    }
  }

  static subdivideSelectedBlocks(app, params = {}) {
    const selected = (SelectionStyleController.getSelectedFeatures(app) || [])
      .filter(f => f.type === 'Polygon' && !isDerived(f) && !FeatureSyncController.isFeatureLocked(app, f.id));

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
    const baseCode = params.blockCode || 'Q-01';
    const subdivisao = {
      lotMode: params.lotMode || 'frontage',
      frontageMeters: params.frontageMeters ?? 12,
      lotCount: params.lotCount ?? 8,
      targetAreaM2: params.targetAreaM2 ?? 300,
      doubleFront: params.doubleFront !== false,
      orientationMode: params.orientation === 'manual' ? 'manual' : 'auto',
      customAngle: Number(params.customAngle) || 0,
      startNumber: Math.max(1, Number(params.startNumber) || 1),
      prefix: params.lotPrefix || 'Lote'
    };

    ShortcutsController.pushHistory(app, 'Subdividir Quadra em Lotes');
    let total = 0;
    selected.forEach((poly, idx) => {
      const info = readGroup(poly);
      if (!info || info.tipo !== 'quadra') {
        // Polígono comum vira o MESTRE de uma quadra: depois os lotes se editam por parâmetros
        const code = poly.properties?.quadra
          || (selected.length > 1 ? UrbanGenerator.incrementCode(baseCode, idx) : baseCode);
        tagGroup(poly, { groupId: makeId('grp_quadra'), tipo: 'quadra', papel: 'mestre', params: { quadra: code, subdivisao: null } });
        poly.properties.quadra = code;
      }
      // Subdividir de novo a mesma quadra SUBSTITUI os lotes (sem duplicar)
      const res = UrbanParametricSync.regenerate(app, poly.id, { subdivisao }, { history: false });
      if (res) total += res.members;
    });

    this.sync(app);
    if (total === 0) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Nenhum lote gerado',
        mensagem: 'A área selecionada é pequena demais para os parâmetros informados (reduza a testada, a área alvo ou a quantidade).',
        duracao: 3500
      });
      return;
    }
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Subdividir Quadra em Lotes',
      mensagem: `${total} lote(s) na camada Lotes. Edite os parâmetros na aba Inspeção quando quiser.`,
      duracao: 3500
    });
  }

  /**
   * Acha os espaços fechados pelas ruas (eixos paramétricos) e cria/atualiza as quadras.
   * Quadras automáticas existentes são atualizadas (e seus lotes regerados); quadras
   * desenhadas à mão dentro do espaço são respeitadas.
   */
  static detectBlocks(app) {
    const streetMasters = (app.features || []).filter(f => {
      const g = readGroup(f);
      return g && g.tipo === 'rua' && g.papel === 'mestre' && f.type === 'LineString' && Array.isArray(f.coordinates);
    });
    if (streetMasters.length < 3) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Detectar Quadras',
        mensagem: 'Trace pelo menos 3 ruas que se encontrem formando um circuito fechado.',
        duracao: 4000
      });
      return;
    }

    const streets = streetMasters.map(f => {
      const p = UrbanParametricSync.selectionInfo(app, [f])?.params || {};
      // a quadra começa no fundo do passeio; com ciclovia, a meia largura cresce pela maior delas (aproximação simétrica)
      const bike = Math.max(Number(p.bikeLeft) || 0, Number(p.bikeRight) || 0);
      return { id: f.id, coords: f.coordinates, halfWidth: (Number(p.roadWidth) || 9) / 2 + bike + (Number.isFinite(Number(p.sidewalkWidth)) ? Number(p.sidewalkWidth) : 2.5) };
    });
    const faces = detectBlocks(streets, { snapTolerance: 4, minAreaM2: 80 });
    if (faces.length === 0) {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Detectar Quadras',
        mensagem: 'Nenhum espaço fechado encontrado. As ruas precisam se encontrar (pontas a até 4 m) e fechar um circuito.',
        duracao: 5000
      });
      return;
    }

    const layerIds = this.prepareLayers(app, 'block');
    if (!layerIds) return;

    const blocks = (app.features || []).filter(f => {
      const g = readGroup(f);
      return g && g.tipo === 'quadra' && g.papel === 'mestre' && f.type === 'Polygon';
    });
    const usedCodes = new Set((app.features || []).map(f => f.properties?.quadra).filter(Boolean));
    const params = app.urbanParams?.getParams?.() || {};
    let nextCode = params.blockCode || 'Q-01';
    const takeCode = () => {
      while (usedCodes.has(nextCode)) nextCode = UrbanGenerator.incrementCode(nextCode);
      usedCodes.add(nextCode);
      return nextCode;
    };

    const created = [];
    const toUpdate = [];
    let skippedManual = 0;
    const matchedAuto = new Set();

    for (const face of faces) {
      const inside = blocks.filter(b => {
        const r = outerRingOf(b);
        return r && r.length >= 3 && pointInRing(ringCentroid(r), face.ring);
      });
      const auto = inside.find(b => b.properties?.deteccao === 'auto' && !matchedAuto.has(b.id));
      if (auto) {
        matchedAuto.add(auto.id);
        if (!sameRing(outerRingOf(auto), face.ring) && auto.locked !== true) toUpdate.push({ block: auto, ring: face.ring });
      } else if (inside.length > 0) {
        skippedManual++;
      } else {
        const code = takeCode();
        const block = UrbanGenerator.formatAsBlock({
          id: makeId('exp_quadra'),
          type: 'Polygon',
          coordinates: face.ring,
          properties: {},
          createdAt: new Date().toISOString()
        }, { blockCode: code, layerId: layerIds.blocks, auto: true });
        if (block) created.push(block);
      }
    }
    const stale = blocks.filter(b => b.properties?.deteccao === 'auto' && !matchedAuto.has(b.id)).length;

    if (created.length === 0 && toUpdate.length === 0) {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Detectar Quadras',
        mensagem: skippedManual > 0
          ? `${faces.length} espaço(s) fechado(s) já têm quadra desenhada à mão; nada a criar.`
          : 'As quadras já estão atualizadas com as ruas atuais.',
        duracao: 3500
      });
      return;
    }

    ShortcutsController.pushHistory(app, 'Detectar Quadras');
    if (created.length > 0) {
      this._commitCreatedFeatures(app, created, 'Detectar Quadras', '', { skipHistory: true, silent: true });
    }
    for (const { block, ring } of toUpdate) {
      block.coordinates = ring;
      block.properties = { ...block.properties, ...FeatureGeometryUtils.computeMetricProperties(block) };
      // Salva o mestre e regera os lotes (se a quadra já foi subdividida)
      UrbanParametricSync.regenerate(app, block.id, {}, { history: false });
    }
    app.urbanParams?.setParam('blockCode', UrbanGenerator.incrementCode(nextCode));
    this.sync(app);

    const parts = [];
    if (created.length) parts.push(`${created.length} quadra(s) criada(s)`);
    if (toUpdate.length) parts.push(`${toUpdate.length} atualizada(s)`);
    if (skippedManual) parts.push(`${skippedManual} já tinham quadra manual`);
    if (stale) parts.push(`${stale} quadra(s) automática(s) não fecham mais espaço (mantidas)`);
    UIToast.notificar({ tipo: 'sucesso', titulo: 'Detectar Quadras', mensagem: `${parts.join(' · ')}.`, duracao: 5000 });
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
    ShortcutsController.pushHistory(app, 'Gerar Sistema Viário');
    let made = 0;
    selected.forEach((line, idx) => {
      const name = selected.length > 1
        ? `${params.streetName || 'Rua Projetada'} ${idx + 1}`
        : (params.streetName || line.name || 'Rua Projetada');
      // A linha original VIRA o eixo mestre da rua (sai do mapa e o kit cria o bloco no lugar)
      UrbanParametricSync.apply(app, { removedIds: [line.id] });
      const r = this._insertStreet(app, layerIds, line.coordinates, { ...params, streetName: name });
      if (r?.ok) made++;
      else UrbanParametricSync.apply(app, { created: [line] });
    });

    if (made === 0) {
      this._warnNothingCreated('Converter Eixo em Rua', 'As linhas selecionadas são curtas ou degeneradas demais para gerar uma rua.');
      return;
    }
    this.sync(app);
    UIToast.notificar({ tipo: 'sucesso', titulo: 'Gerar Sistema Viário', mensagem: `${made} rua(s) gerada(s) com pista e calçadas.`, duracao: 3500 });
  }

  /** Insere uma rua (bloco do kit) a partir do eixo. O app persiste o que voltar em `persistBlock`. */
  static _insertStreet(app, layerIds, axis, params = {}) {
    const include = params.includeCenterline !== false;
    const look = streetAxisLook(include);
    const name = String(params.streetName ?? '').trim() || 'Rua Projetada';
    const coords = (axis || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(p => [p[0], p[1]]);
    const r = app.mapEngine?.insertBlock?.('rua', {
      layerId: layerIds[look.layerKey],
      groupId: makeId('grp_rua'),
      guide: { tipo: 'LineString', coordenadas: coords },
      params: {
        streetName: name,
        roadWidth: Number(params.roadWidth) || 9,
        sidewalkWidth: Number.isFinite(Number(params.sidewalkWidth)) && params.sidewalkWidth !== '' && params.sidewalkWidth != null ? Number(params.sidewalkWidth) : 2.5,
        bikeLeft: Math.min(6, Math.max(0, Number(params.bikeLeft) || 0)),
        bikeRight: Math.min(6, Math.max(0, Number(params.bikeRight) || 0)),
        includeCenterline: include,
        dashLength: Math.min(20, Math.max(0, Number.isFinite(Number(params.dashLength)) ? Number(params.dashLength) : 3)),
        dashGap: Math.min(30, Math.max(0.5, Number(params.dashGap) || 4)),
        noPassLength: Math.min(60, Math.max(0, Number.isFinite(Number(params.noPassLength)) ? Number(params.noPassLength) : 15)),
        noPassDouble: params.noPassDouble === true,
        lineWidth: Math.min(1, Math.max(0, Number.isFinite(Number(params.lineWidth)) ? Number(params.lineWidth) : 0.15))
      },
      properties: { name: `Eixo · ${name}`, category: look.category, tipo_urbano: 'sinalizacao_horizontal', subtipo: look.subtipo, nome_via: name },
      style: look.kit
    });
    if (r?.ok && app.collabHub) FeatureSyncController.recordAudit(app, `Rua "${name}"`, 'Urbanismo');
    return r;
  }

  /**
   * Intercepta feição recém-desenhada no mapa quando um modo experimental está ativo.
   * @returns {boolean} true se o controlador consumiu o desenho
   */
  static handleDrawing(app, rawFeature) {
    const mode = app._urbanMode;
    if (!mode || !rawFeature) return false;

    const params = app.urbanParams?.getParams?.() || {};
    const layerIds = this.prepareLayers(app, mode);
    if (!layerIds) return true;

    if (mode === 'block' && rawFeature.type === 'Polygon') {
      const code = params.blockCode || 'Q-01';
      const block = UrbanGenerator.formatAsBlock(rawFeature, { blockCode: code, layerId: layerIds.blocks });
      if (block) {
        this._commitCreatedFeatures(app, [block], 'Criar Quadra', `Quadra ${code} adicionada.`, { selectCreated: false });
        app.urbanParams?.setParam('blockCode', UrbanGenerator.incrementCode(code));
      } else {
        this._warnNothingCreated('Criar Quadra', 'Não foi possível criar a quadra com este desenho.');
      }
      return true;
    }

    if (mode === 'street' && rawFeature.type === 'LineString') {
      ShortcutsController.pushHistory(app, 'Traçar Rua');
      const name = params.streetName || 'Rua Projetada';
      const r = this._insertStreet(app, layerIds, rawFeature.coordinates, params);
      if (r?.ok) {
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Traçar Rua', mensagem: `${name} criada com pista e calçadas.`, duracao: 3500 });
        app.urbanParams?.setParam('streetName', UrbanGenerator.incrementCode(name));
      } else {
        this._warnNothingCreated('Traçar Rua', 'O eixo é curto demais. Trace uma linha com pelo menos dois pontos distintos.');
      }
      return true;
    }

    if (mode === 'corner' && rawFeature.type === 'Point') {
      const corner = this.cornerParams(app);
      const shape = corner.cornerShape;
      const raio = shape === 'padrao' ? null : Number(corner.cornerRadius);
      RoadNetworkController.adjustCornerAt(app, rawFeature.coordinates, {
        raio: raio == null || Number.isFinite(raio) ? raio : 6,
        canto: shape === 'padrao' ? undefined : shape,
        papel: corner.cornerTarget === 'calcada' ? 'calcada' : 'pista'
      });
      this.sync(app);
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

    if (mode === 'plant' && rawFeature.type === 'Point') {
      const type = VEGETATION_CATALOG[params.plantType] ? params.plantType : 'arvore_copa';
      const spec = VEGETATION_CATALOG[type];
      const raw = Number(params.plantDiameter);
      const { min, max } = VEGETATION_DIAMETER_RANGE;
      const diameter = Number.isFinite(raw) && raw > 0 ? Math.min(max, Math.max(min, raw)) : spec.diameter;
      const r = this._insertKitBlock(app, 'vegetacao', 'Inserir Vegetação', {
        layerId: layerIds.vegetation,
        groupId: makeId('grp_veg'),
        guide: { tipo: 'Point', coordenada: [rawFeature.coordinates[0], rawFeature.coordinates[1]] },
        params: { plantType: type, diameter },
        properties: { name: spec.label, category: 'Vegetação', tipo_urbano: 'vegetacao', especie: type, diametro_copa_m: `${diameter.toFixed(1)} m` },
        style: { corPreenchimento: '#7c4a1e', opacidadePreenchimento: 1, corTraco: '#ffffff', espessuraTraco: 1, icone: 'pin', tamanhoIcone: 7, mostrarRotulo: false }
      });
      if (r?.ok) {
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Inserir Vegetação', mensagem: `"${spec.label}" inserida.`, duracao: 3500 });
      } else {
        this._warnNothingCreated('Inserir Vegetação', 'Posição inválida para a vegetação.');
      }
      return true;
    }

    if (mode === 'crosswalk' && rawFeature.type === 'LineString') {
      const coords = rawFeature.coordinates;
      const a = coords[0];
      const b = coords[coords.length - 1];
      const widthM = Array.isArray(a) && Array.isArray(b)
        ? Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180))
        : 0;
      if (widthM < 1) {
        this._warnNothingCreated('Criar Faixa de Pedestres', 'A linha precisa ter pelo menos 1 m de largura, atravessando a rua.');
        return true;
      }
      const r = this._insertKitBlock(app, 'faixa', 'Criar Faixa de Pedestres', {
        layerId: layerIds.signage,
        groupId: makeId('grp_faixa'),
        guide: { tipo: 'LineString', coordenadas: [[a[0], a[1]], [b[0], b[1]]] },
        params: { crosswalkDepth: nearestCrosswalkDepth(params.crosswalkDepth ?? 3) },
        properties: { name: 'Linha da Faixa de Pedestres', category: 'Sinalização Horizontal', tipo_urbano: 'sinalizacao_horizontal', subtipo: 'linha_faixa_pedestres' },
        style: { corTraco: '#e2e8f0', espessuraTraco: 1, dashArray: '3, 4', mostrarRotulo: false }
      });
      if (r?.ok) {
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Criar Faixa de Pedestres', mensagem: `Faixa com ${r.criadas - 1} barras gerada.`, duracao: 3500 });
      } else {
        this._warnNothingCreated('Criar Faixa de Pedestres', 'Não foi possível gerar a faixa com este traçado.');
      }
      return true;
    }

    if (mode === 'raised_crosswalk' && rawFeature.type === 'LineString') {
      const coords = rawFeature.coordinates;
      const a = coords[0];
      const b = coords[coords.length - 1];
      const widthM = Array.isArray(a) && Array.isArray(b)
        ? Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180))
        : 0;
      if (widthM < 1) {
        this._warnNothingCreated('Criar Faixa Elevada', 'A linha precisa atravessar a via (mínimo 1 m).');
        return true;
      }
      const r = this._insertKitBlock(app, 'faixa_elevada', 'Criar Faixa Elevada', {
        layerId: layerIds.signage,
        groupId: makeId('grp_faixa_elev'),
        guide: { tipo: 'LineString', coordenadas: [[a[0], a[1]], [b[0], b[1]]] },
        params: {
          compPlato: Number(params.raisedPlatoLength) || 4.0,
          compRampa: Number(params.raisedRampLength) || 1.5,
          compDirecional: Number(params.raisedDirectionalLength) || 2.0
        },
        properties: { name: 'Faixa Elevada (NBR 9050)', category: 'Sinalização Horizontal', tipo_urbano: 'sinalizacao_horizontal', subtipo: 'faixa_elevada' },
        style: { corTraco: '#e2e8f0', espessuraTraco: 1, dashArray: '3, 4', mostrarRotulo: false }
      });
      if (r?.ok) {
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Criar Faixa Elevada', mensagem: `Faixa elevada (${r.criadas - 1} elementos) gerada.`, duracao: 3500 });
      } else {
        this._warnNothingCreated('Criar Faixa Elevada', 'Não foi possível gerar a faixa elevada com este traçado.');
      }
      return true;
    }

    if (mode === 'crossing_reduction' && rawFeature.type === 'LineString') {
      const coords = rawFeature.coordinates;
      const a = coords[0];
      const b = coords[coords.length - 1];
      const lenM = Array.isArray(a) && Array.isArray(b)
        ? Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180))
        : 0;
      if (lenM < 0.5) {
        this._warnNothingCreated('Redução de Travessia', 'Trace uma linha ao longo do meio-fio (mínimo 0,5 m).');
        return true;
      }
      const r = this._insertKitBlock(app, 'reducao_travessia', 'Redução de Travessia', {
        layerId: layerIds.signage,
        groupId: makeId('grp_red_trav'),
        guide: { tipo: 'LineString', coordenadas: [[a[0], a[1]], [b[0], b[1]]] },
        params: {
          larguraRampa: Number(params.crRampWidth) || 1.5,
          compRampa: Number(params.crRampLength) || 1.8,
          abaLateral: Number(params.crFlareWidth) || 1.5,
          larguraCalcada: Number(params.crSidewalkWidth) || 3.0,
          incluirTatil: params.crIncludeTactile !== false ? 'sim' : 'nao',
          inverterLado: params.crFlipSide === true
        },
        properties: { name: 'Redução de Travessia (NBR 9050)', category: 'Acessibilidade (NBR 9050)', tipo_urbano: 'acessibilidade', subtipo: 'reducao_travessia' },
        style: { corTraco: '#eab308', espessuraTraco: 1.2, dashArray: '3, 4', mostrarRotulo: false }
      });
      if (r?.ok) {
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Redução de Travessia', mensagem: `Travessia acessível (${r.criadas - 1} elementos) gerada.`, duracao: 3500 });
      } else {
        this._warnNothingCreated('Redução de Travessia', 'Não foi possível gerar a redução de travessia.');
      }
      return true;
    }

    return false;
  }

  static _warnNothingCreated(titulo, mensagem) {
    UIToast.notificar({ tipo: 'alerta', titulo, mensagem, duracao: 3500 });
  }

  static _commitCreatedFeatures(app, created, historyLabel, toastMsg, { selectCreated = true, skipHistory = false, silent = false } = {}) {
    if (!created || created.length === 0) return;
    if (!skipHistory) ShortcutsController.pushHistory(app, historyLabel);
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
    if (silent) return;
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: historyLabel,
      mensagem: toastMsg,
      duracao: 3500
    });
  }
}
