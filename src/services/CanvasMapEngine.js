/* ==========================================================================
   ConecteMapas - CanvasMapEngine
   Motor cartográfico do app (substituiu o antigo MapEngine, removido), apoiado no <ui-canvas-cad> (ui-components-kit).
   O componente é dono do mapa e faz: renderização de feições, culling/clusters, hit-test,
   seleção (clique, caixa, laço), popup, snap, edição de vértices, ferramentas de desenho,
   medição, divisão, conta-gotas, versões oficial × prévia e cursores remotos.

   Este adaptador só traduz:
   - feições do app ({ type, coordinates, style, ... }) <-> Feicao do componente;
   - métodos do MapEngine -> métodos do componente;
   - eventos `cad-*` -> callbacks (onFeatureCreated, onFeaturesSelected, ...).
   Os consumidores (HeaderBar, ContextMenu, controllers...) não mudam.
   ========================================================================== */

import L from 'leaflet';
import { UIToast } from '@thibezer/ui-components-kit';
import { CanvasHost } from './MapEngine/CanvasHost.js';
import { VertexEditHUD } from '../components/VertexEditHUD.js';
import { FeatureGeometryUtils } from './MapEngine/FeatureGeometryUtils.js';
import { GeometryVersionManager } from './GeometryVersionManager.js';
import { SpatialIndex } from './SpatialIndex.js';
import { BasemapCatalog } from './BasemapCatalog.js';
import { FeatureStyle } from './FeatureStyle.js';
import { flattenLayersVisualOrder } from './LayerOrder.js';
import { vegetationScaleHandle, vegetationTrunkMaxM } from './UrbanGenerator.js';
import { dropLegacyDerived, isKitBlockType, normalizeLegacyParams, registerUrbanBlocks } from './UrbanBlocks.js';
import { SNAP_TYPES, DEFAULT_SNAP_TYPES, SNAP_STORAGE_KEY, sanitizeSnapTypes } from './SnapConfig.js';

export { SNAP_TYPES, DEFAULT_SNAP_TYPES };

/** Ferramenta do app -> ferramenta do componente (`select` = nenhuma). */
const TOOL_TO_KIT = {
  point: 'ponto',
  text: 'texto',
  line: 'linha',
  polygon: 'poligono',
  rectangle: 'retangulo',
  ellipse: 'elipse',
  'regular-polygon': 'poligono-regular',
  star: 'estrela',
  circle: 'circulo',
  pen: 'caneta',
  'pen-select': 'selecao-laco',
  split: 'dividir',
  offset: 'offset',
  measure: 'medir-distancia',
  'measure-area': 'medir-area',
  eyedropper: 'conta-gotas',
  move: 'mover',
  rotate: 'girar',
  mirror: 'espelhar',
  scale: 'escalar',
  array: 'matriz',
  'array-polar': 'matriz-polar',
  trim: 'aparar',
  extend: 'estender',
  fillet: 'concordar',
  chamfer: 'chanfrar',
  hatch: 'hachura'
};
/** Ferramentas de desenho que ficam ativas após concluir uma figura. */
const REARM_TOOLS = new Set(['point', 'line', 'polygon', 'rectangle', 'ellipse', 'regular-polygon', 'star', 'circle', 'pen']);
const KIT_TO_TOOL = Object.fromEntries(Object.entries(TOOL_TO_KIT).map(([app, kit]) => [kit, app]));

/** Ação do popup do componente -> ação que o app já entende. */
const POPUP_ACTION = {
  inspecionar: 'inspect',
  zoom: 'zoom',
  vertices: 'edit-vertex',
  copiar: 'copy-coords'
};

const SPLIT_FAIL_MESSAGE = {
  'nenhum-poligono': 'Nenhum polígono encontrado sob a linha de corte ou a linha não cruzou de uma borda a outra.',
  'sem-intersecao': 'A linha de corte precisa atravessar o polígono de uma borda a outra.',
  bloqueada: 'O polígono está bloqueado.',
  'poligono-com-furos': 'Polígonos com furos são divididos pela tabela de vértices do Inspetor.',
  'geometria-invalida': 'Geometria inválida para a divisão.'
};

const SVG_MARKER_ICONS = new Set(['tower', 'tree', 'warning', 'water', 'boundary', 'tree_round', 'tree_conifer', 'palm', 'shrub', 'flower', 'grass', 'hedge']);

const HIDDEN_PROPERTIES = new Set([
  'Área (ha)', 'Área (m²)', 'Perímetro', 'Extensão', 'Raio', 'Área Coberta', 'radius', 'raio', 'visible', 'text'
]);
const Z_INDEX_BASE = 410;
const Z_INDEX_STEP = 10;

export class CanvasMapEngine {
  constructor(containerId, options = {}) {
    this.containerId = containerId;
    this.options = {
      center: options.center || [-23.7661, -53.3206],
      zoom: options.zoom || 14,
      ...options
    };

    this.map = null;
    this.host = null;
    this.baseLayers = {};
    this.currentBaseLayer = null;
    this.currentBasemapName = null;

    this.onFeatureCreated = options.onFeatureCreated || (() => {});
    this.onFeatureUpdated = options.onFeatureUpdated || (() => {});
    this.onFeatureOffset = options.onFeatureOffset || (() => {});
    this.onFeaturesTransformed = options.onFeaturesTransformed || (() => {});
    this.onFeatureScaled = options.onFeatureScaled || (() => {});
    this.onBlockChanged = options.onBlockChanged || (() => {});
    this.onBlockMoved = options.onBlockMoved || (() => {});
    this._blockMoveHandle = null;
    this._blockMovePreview = null;
    /** O app é a fonte da verdade das feições (o cache `_featureMap` pode ficar atrás de edições feitas só no app). */
    this.resolveFeature = options.resolveFeature || null;
    this.onFeatureSelected = options.onFeatureSelected || (() => {});
    this.onFeaturesSelected = options.onFeaturesSelected || (() => {});
    this.onCursorMove = options.onCursorMove || (() => {});
    this.onToolChange = options.onToolChange || (() => {});
    this.onContextMenu = options.onContextMenu || (() => {});
    this.onTextPromptRequested = options.onTextPromptRequested || (() => {});
    this.onFeatureAction = options.onFeatureAction || (() => {});
    this.onMeasurement = options.onMeasurement || (() => {});

    this.selectedFeatureId = null;
    this.selectedFeatureIds = new Set();
    this.snappingEnabled = true;
    this.snapTypes = this._loadSnapTypes();
    this.onSnappingChange = options.onSnappingChange || (() => {});
    this.onSnapTypesChange = options.onSnapTypesChange || (() => {});
    this.onToggleSnap = options.onToggleSnap || null;
    // Zoom/enquadramento por conta própria (selecionar, importar, abrir projeto). Os botões de enquadrar
    // continuam funcionando sempre. Preferência do operador, guardada neste navegador.
    this.autoZoomEnabled = typeof localStorage !== 'undefined' ? (localStorage.getItem('cm_auto_zoom') !== 'false') : true;
    this.activeDrawingStyles = {};
    this.activeDrawingLayer = null;

    this.showPreviewGeometries = false;
    this.individualPreviewToggles = new Set();
    this.popupEnabled = typeof localStorage !== 'undefined' ? (localStorage.getItem('cm_feature_popup_enabled') === 'true') : false;
    // Rótulos das feições: preferência do operador, guardada neste navegador (padrão: visíveis).
    this.labelsVisible = typeof localStorage !== 'undefined' ? (localStorage.getItem('cm_labels_visible') !== 'false') : true;

    const rawQuality = options.quality || options.qualidade || (typeof localStorage !== 'undefined' ? localStorage.getItem('cm_canvas_qualidade') : null);
    this.quality = (rawQuality === 'media' || rawQuality === 'baixa') ? rawQuality : 'alta';
    this.onQualityChange = options.onQualityChange || (() => {});

    this.spatialCalibration = this._loadSpatialCalibration(options.calibration || options.calibracao);
    this.onCalibrationChange = options.onCalibrationChange || (() => {});

    this._tool = 'select';
    this._features = [];
    this._featureMap = new Map();
    this._layers = [];
    this._layerMap = new Map();
    /** id da feição -> { ref, layerId, layerSig, entidadeId } do que já está no componente */
    this._applied = new Map();
    this._vertexCallback = null;
    this._remoteCursors = new Set();
    this._cursorRaf = null;
    this._disposers = [];

    this._initMap();
    // Definições dos blocos urbanos: antes de qualquer dado entrar no componente
    const blocks = registerUrbanBlocks(this.host);
    if (!blocks.ok) console.warn('[CanvasMapEngine] blocos não registrados:', blocks.erros);
    this._bindKitEvents();
    this._bindMapEvents();

    // Shim: o resto do app pergunta se há edição de vértices em curso
    this.vertexEditor = {
      isEditing: () => Boolean(this.host && this.host.editandoVertices),
      get editingFeature() { return null; },
      stopEditing: () => this.stopVertexEditing()
    };
  }

  // ------------------------------------------------------------------------
  // Mapa e mapas base
  // ------------------------------------------------------------------------

  _initMap() {
    const { host, map } = CanvasHost.mount(this.containerId, { qualidade: this.quality });
    this.host = host;
    this.map = map;

    // Zoom máximo (28) vem do kit; não sobrescrever aqui
    this.map.setView(this.options.center, this.options.zoom, { animate: false });
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    // O app já trata a tecla S (atalho + toast + botão da barra); o componente não deve alternar de novo
    host.definirAtalhoSnap(false);
    this.snappingEnabled = host.snapLigado !== undefined ? Boolean(host.snapLigado) : true;
    if (typeof host.definirTiposSnap === 'function') {
      host.definirTiposSnap(this.snapTypes);
    }
    if (this.spatialCalibration && typeof host.definirCalibracaoEspacial === 'function') {
      const applied = host.definirCalibracaoEspacial(this.spatialCalibration);
      if (applied && typeof applied === 'object') this.spatialCalibration = { ...applied };
    }
    // Barra da edição de vértices no padrão do app (kit >= 2.48; em versão antiga fica a barra do kit)
    this._vertexHud = VertexEditHUD.install(host, {
      alternarSnap: () => (typeof this.onToggleSnap === 'function' ? this.onToggleSnap() : this.toggleSnapping())
    });
    this._applyPopupMode();
    this._applyLabelsVisible();
    this._updatePopupMargins();

    this._initBaseLayers();
  }

  _initBaseLayers() {
    // Mesma lista das pranchas (BasemapCatalog); 'none' é tratado em setBaseLayer
    this.baseLayers = {};
    // Fundo acompanha o zoom máximo do mapa (definido pelo kit); acima do nativo, os tiles são ampliados
    const maxZoomMapa = Number.isFinite(this.map?.getMaxZoom?.()) ? this.map.getMaxZoom() : 22;
    BasemapCatalog.list().forEach(b => {
      if (b.tiles.length === 0) return;
      const tiles = b.tiles.map(t => L.tileLayer(t.url, {
        maxNativeZoom: t.maxNativeZoom, maxZoom: maxZoomMapa, attribution: t.attribution, crossOrigin: true
      }));
      this.baseLayers[b.id] = tiles.length === 1 ? tiles[0] : L.layerGroup(tiles);
    });

    this.setBaseLayer(this.options.initialBasemap !== undefined ? this.options.initialBasemap : 'google_satelite');
  }

  setBaseLayer(name) {
    if (this.currentBaseLayer) {
      this.map.removeLayer(this.currentBaseLayer);
      this.currentBaseLayer = null;
    }
    const container = this.map ? this.map.getContainer() : null;
    if (!name || name === 'none') {
      if (container) container.classList.add('cm-no-basemap');
      this.currentBasemapName = 'none';
      return;
    }
    if (container) container.classList.remove('cm-no-basemap');
    // Aceita as chaves antigas (branco, cartodb_*...); desconhecida segue sem fundo como antes
    const key = BasemapCatalog.normalize(name, name);
    if (key === 'none') {
      if (container) container.classList.add('cm-no-basemap');
      this.currentBasemapName = 'none';
      return;
    }
    const target = this.baseLayers[key];
    if (target) {
      target.addTo(this.map);
      this.currentBaseLayer = target;
      this.currentBasemapName = name;
    }
  }

  // ------------------------------------------------------------------------
  // Eventos do componente -> callbacks do app
  // ------------------------------------------------------------------------

  _on(type, handler) {
    this.host.addEventListener(type, handler);
    this._disposers.push(() => this.host.removeEventListener(type, handler));
  }

  _bindKitEvents() {
    this._on('cad-selecao', (e) => {
      if (this._tool === 'pen-select') {
        this.host.definirFerramenta(null);
        this._syncToolState('select');
      }
      const features = (e.detail.feicoes || []).map(f => this._featureMap.get(f.id)).filter(Boolean);
      this.selectedFeatureIds = new Set(features.map(f => f.id));
      this.selectedFeatureId = features.length === 1 ? features[0].id : null;
      // O componente abre o popup logo depois deste evento: ajusta o auto-pan antes
      this._updatePopupMargins();
      this.onFeaturesSelected(features);
      this._syncBlockMoveHandle();
    });

    this._on('cad-feicao-selecionada', (e) => {
      const feicao = e.detail.feicao;
      this.onFeatureSelected(feicao ? (this._featureMap.get(feicao.id) || null) : null);
    });

    this._on('cad-feicao-escalada', (e) => {
      const feat = this._featureMap.get(e.detail?.id);
      if (feat && Number.isFinite(e.detail?.raioM)) this.onFeatureScaled(feat, e.detail.raioM);
    });

    this._on('cad-feicao-acao', (e) => {
      const feat = this._featureMap.get(e.detail.feicao?.id);
      const action = POPUP_ACTION[e.detail.acao];
      if (feat && action) this.onFeatureAction(action, feat);
    });

    this._on('cad-feicao-menu', (e) => {
      const { feicao, coordenada, x, y } = e.detail;
      const latlng = L.latLng(coordenada[0], coordenada[1]);
      this.onContextMenu({
        latlng,
        point: this.map.latLngToContainerPoint(latlng),
        originalEvent: { clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} },
        feature: feicao ? (this._featureMap.get(feicao.id) || null) : null
      });
    });

    this._on('cad-ferramenta', (e) => this._syncToolState(KIT_TO_TOOL[e.detail.ferramenta] || 'select'));

    this._on('cad-snap', (e) => {
      this.snappingEnabled = Boolean(e.detail.ligado);
      if (typeof this.onSnappingChange === 'function') this.onSnappingChange(this.snappingEnabled);
    });

    this._on('cad-snap-tipos', (e) => {
      const incoming = e.detail?.tipos;
      if (incoming && typeof incoming === 'object') {
        this.snapTypes = this._sanitizeSnapTypes(incoming);
        this._persistSnapTypes();
        if (typeof this.onSnapTypesChange === 'function') {
          this.onSnapTypesChange(this.getSnapTypes());
        }
      }
    });

    this._on('cad-calibracao-alterada', (e) => {
      const incoming = e.detail?.calibracao;
      if (incoming && typeof incoming === 'object') {
        this.spatialCalibration = { ...incoming };
        this._persistSpatialCalibration(this.spatialCalibration);
        if (typeof this.onCalibrationChange === 'function') {
          this.onCalibrationChange(this.getSpatialCalibration());
        }
      }
    });

    this._on('cad-feicao-criada', (e) => this._handleKitCreated(e.detail));
    for (const type of ['cad-bloco-inserido', 'cad-bloco-regerado', 'cad-bloco-explodido']) {
      this._on(type, (e) => this._handleKitBlock(e.detail));
    }
    this._on('cad-bloco-erro', (e) => console.warn('[CanvasMapEngine] bloco recusado:', e.detail));
    this._on('cad-medicao', (e) => this._handleKitMeasure(e.detail));
    this._on('cad-feicao-dividida', (e) => this._handleKitSplit(e.detail));
    this._on('cad-feicao-offset', (e) => this._handleKitOffset(e.detail));
    this._on('cad-divisao-falhou', (e) => {
      this.host.definirFerramenta(null);
      this._syncToolState('select');
      if (typeof this.onSplitFailed === 'function') this.onSplitFailed(SPLIT_FAIL_MESSAGE[e.detail.motivo]);
    });
    this._on('cad-conta-gotas', (e) => {
      const feat = e.detail.feicao ? this._featureMap.get(e.detail.feicao.id) : null;
      this.host.definirFerramenta(null);
      this._syncToolState('select');
      if (feat && typeof this.onEyedropperSampled === 'function') this.onEyedropperSampled(feat, null);
    });

    this._on('cad-feicao-atualizada', (e) => this._handleKitUpdated(e.detail));
    // mover, girar, espelhar, escalar, aparar, estender, concordar, chanfrar, matriz e hachura
    this._on('cad-feicao-movida', (e) => this._handleKitTransform('mover', e.detail.feicoes));
    this._on('cad-feicao-transformada', (e) => this._handleKitTransform(e.detail.operacao, e.detail.feicoes));
    this._on('cad-edicao-iniciada', () => {
      if (typeof this.onVertexEditChange === 'function') this.onVertexEditChange(true);
    });
    this._on('cad-edicao-concluida', () => {
      this._vertexCallback = null;
      if (typeof this.onVertexEditChange === 'function') this.onVertexEditChange(false);
    });
    this._on('cad-edicao-recusada', (e) => this._notifyEditRefused(e.detail.motivo));
    this._on('cad-desenho-recusado', (e) => {
      if (e.detail.motivo === 'camada-bloqueada') {
        UIToast.notificar({ tipo: 'alerta', titulo: 'Camada bloqueada', mensagem: 'Desbloqueie a camada ativa para desenhar nela.', duracao: 2500 });
      }
    });
  }

  _bindMapEvents() {
    let pending = false;
    let last = null;
    const onMove = (e) => {
      last = e;
      if (pending) return;
      pending = true;
      this._cursorRaf = requestAnimationFrame(() => {
        pending = false;
        this._cursorRaf = null;
        if (last) this.onCursorMove(last.latlng);
      });
    };
    this.map.on('mousemove', onMove);
    this._disposers.push(() => this.map && this.map.off('mousemove', onMove));
  }

  _syncToolState(tool) {
    if (tool === this._tool) return;
    this._tool = tool;
    const isMeasure = tool === 'measure' || tool === 'measure-area';
    this.map?.getContainer?.()?.classList?.toggle('cm-measuring-tool', isMeasure);
    this.onToolChange(tool);
    this._syncBlockMoveHandle();
  }

  _notifyEditRefused(motivo) {
    const text = {
      'poligono-com-furos': 'Polígonos com furos ou multipartes são editados pela tabela de vértices do Inspetor.',
      'tipo-nao-suportado': 'Este tipo de feição não tem vértices editáveis no mapa.',
      'membro-de-bloco': 'Esta feição é derivada de um bloco. Edite o mestre ou os parâmetros do bloco.',
      'muitos-vertices': 'Geometria com vértices demais para editar no mapa; use a tabela de vértices do Inspetor.'
    }[motivo];
    if (!text) return; // 'bloqueada': o app sempre ignorou em silêncio
    UIToast.notificar({
      tipo: 'alerta',
      titulo: motivo === 'poligono-com-furos' ? 'Geometria com Múltiplas Partes' : 'Edição não disponível',
      mensagem: text,
      duracao: 4000
    });
  }

  /** O painel lateral flutua sobre o mapa: o auto-pan do popup precisa desviar dele também. */
  _updatePopupMargins() {
    if (!this.host) return;
    const direita = this._rightOverlayPadding();
    this.host.definirMargensPopup({ topo: 76, base: 40, esquerda: 24, direita });
    // HUDs de desenho e edição de vértices ficam no topo (ver CanvasHost): centralizam na área livre,
    // fora da barra de ferramentas à esquerda e do painel lateral à direita
    // esquerda: 124 = mesma faixa livre do HUD de seleção (a paleta de ferramentas ocupa ~104 px)
    this.host.definirMargensHud?.({ topo: 44, esquerda: 124, direita });
  }

  /**
   * Margem direita em cache: medir o painel a cada seleção forçava o recálculo do layout da página inteira
   * (~12–40 ms com projeto grande). A medida só é refeita quando o mapa, o painel ou a janela mudam.
   */
  _rightOverlayPadding() {
    if (this._rightPadCache == null) {
      this._watchRightOverlay();
      this._rightPadCache = this._measureRightOverlayPadding();
    }
    return this._rightPadCache;
  }

  /** Invalida o cache quando a geometria do painel ou do mapa pode ter mudado (liga uma única vez). */
  _watchRightOverlay() {
    if (this._rightPadWatching || typeof window === 'undefined') return;
    this._rightPadWatching = true;
    const invalidate = () => {
      if (this._rightPadCache == null) return;
      const previous = this._rightPadCache;
      this._rightPadCache = null;
      if (this._rightPadFrame || typeof requestAnimationFrame !== 'function') return;
      // reaplica as margens no próximo quadro, fora do caminho da seleção (e só se mudaram)
      this._rightPadFrame = requestAnimationFrame(() => {
        this._rightPadFrame = 0;
        if (this._rightOverlayPadding() !== previous) this._updatePopupMargins();
      });
    };
    // recolher/expandir anima o painel: mede de novo ao fim da transição dele
    const onTransitionEnd = (e) => {
      if (e.target?.closest?.('#cm-sidebar-panel')) invalidate();
    };
    window.addEventListener('resize', invalidate);
    document.addEventListener('transitionend', onTransitionEnd, true);
    this._disposers.push(() => {
      window.removeEventListener('resize', invalidate);
      document.removeEventListener('transitionend', onTransitionEnd, true);
      if (this._rightPadFrame) cancelAnimationFrame(this._rightPadFrame);
    });
    if (typeof ResizeObserver !== 'undefined' && this.map) {
      const ro = new ResizeObserver(invalidate);
      ro.observe(this.map.getContainer());
      this._disposers.push(() => ro.disconnect());
    }
    if (typeof MutationObserver !== 'undefined') {
      // largura do painel (--cm-sidebar-w no :root) e .collapsed; o painel pode ser re-renderizado
      const mo = new MutationObserver(invalidate);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
      const mount = document.getElementById('layer-panel-mount');
      if (mount) mo.observe(mount, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
      this._disposers.push(() => mo.disconnect());
    }
  }

  _measureRightOverlayPadding() {
    const base = 24;
    const panel = typeof document !== 'undefined' ? document.getElementById('cm-sidebar-panel') : null;
    if (!panel || !this.map || panel.classList.contains('collapsed')) return base;
    const mapRect = this.map.getContainer().getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    if (panelRect.width === 0 || panelRect.left >= mapRect.right) return base;
    return Math.max(base, Math.round(mapRect.right - panelRect.left) + 16);
  }

  // ------------------------------------------------------------------------
  // Conversão feição do app <-> Feicao do componente
  // ------------------------------------------------------------------------

  _layerSignature(layer) {
    return `${layer?.color || ''}|${layer?.locked ? 1 : 0}|${layer?.strokeWidth ?? ''}|${layer?.dashArray || ''}`;
  }

  _isDeleted(feat) {
    return Boolean(feat.is_deleted || feat._deleted || feat.deleted_at);
  }

  _geometryOf(feat) {
    const n = FeatureGeometryUtils.normalizeCoordinates(feat);
    if (!n) return null;
    switch (feat.type) {
      case 'Point':
        return { tipo: 'Point', coordenada: n };
      case 'Text':
        return { tipo: 'Text', coordenada: n, texto: String(feat.properties?.text ?? feat.name ?? '').trim() || 'Texto' };
      case 'Circle':
        return { tipo: 'Circle', centro: n, raioMetros: Number(feat.radius) > 0 ? Number(feat.radius) : 500 };
      case 'LineString': {
        const multi = Array.isArray(n[0]) && Array.isArray(n[0][0]);
        const curva = multi ? null : this._curveOf(feat, n);
        return { tipo: 'LineString', coordenadas: multi ? n[0] : n, ...(curva ? { curva } : {}) };
      }
      case 'Polygon': {
        const multi = Array.isArray(n[0]) && Array.isArray(n[0][0]);
        const curva = multi ? null : this._curveOf(feat, n);
        return { tipo: 'Polygon', aneis: multi ? n : [n], ...(curva ? { curva } : {}) };
      }
      default:
        return null;
    }
  }

  /** Assinatura dos vértices de apoio: se mudarem fora do componente (mover, girar...), a curva guardada deixa de valer. */
  _curveSig(coords) {
    const a = coords?.[0], b = coords?.[coords.length - 1];
    // 5 casas (~1 m): o salvamento quantiza as coordenadas (GeoCompressor), então a assinatura tem de sobreviver a isso
    const r = (v) => Number(v).toFixed(5);
    return Array.isArray(coords) && a && b ? `${coords.length}|${r(a[0])},${r(a[1])}|${r(b[0])},${r(b[1])}` : '';
  }

  /** Nós Bézier da Caneta guardados na feição (só valem enquanto os vértices de apoio são os mesmos). */
  _curveOf(feat, coords) {
    const c = feat.properties?._curve;
    if (!c || !Array.isArray(c.nos) || c.nos.length < 2) return null;
    return c.sig === this._curveSig(coords) ? c.nos : null;
  }

  /** Grava (ou limpa) os nós Bézier na feição do app a partir da geometria do componente. */
  _storeCurve(target, geometria) {
    const coords = geometria.tipo === 'Polygon' ? geometria.aneis?.[0] : geometria.coordenadas;
    const curva = (geometria.tipo === 'Polygon' ? geometria.aneis?.length === 1 : true) ? geometria.curva : null;
    if (Array.isArray(curva) && curva.length >= 2 && target.coordinates?.length === coords?.length) {
      target.properties = { ...(target.properties || {}), _curve: { nos: curva, sig: this._curveSig(target.coordinates) } };
    } else if (target.properties && '_curve' in target.properties) {
      const { _curve, ...rest } = target.properties;
      target.properties = rest;
    }
  }

  _styleOf(feat, layer) {
    // Mesma leitura de estilo das pranchas (FeatureStyle)
    const st = FeatureStyle.base(feat, layer);
    return {
      corTraco: st.stroke.color,
      corPreenchimento: st.fill.color,
      opacidadePreenchimento: st.fill.opacity,
      espessuraTraco: st.stroke.width,
      dashArray: st.stroke.dash,
      // Tracejado em metros do mundo (eixo das ruas): acompanha o zoom; vence o dashArray em px
      dashMetros: feat?.style?.strokeDashMeters || undefined,
      setasSentido: feat?.style?.directionArrows === true ? true : undefined,
      espessuraMetros: Number(feat?.style?.strokeWidthMeters) > 0 ? Number(feat.style.strokeWidthMeters) : undefined,
      icone: SVG_MARKER_ICONS.has(st.marker.icon) ? st.marker.icon : undefined,
      tamanhoIcone: st.marker.size,
      // Tronco da planta: de longe encolhe com a copa (não a cobre)
      tamanhoIconeMaxM: vegetationTrunkMaxM(feat) ?? undefined,
      rotacaoIcone: st.marker.rotation,
      mostrarRotulo: st.label.show,
      campoRotulo: st.label.field,
      halo: st.text.halo,
      tamanhoFonte: st.text.size,
      // Alça de escala do kit (arrastar a borda muda o tamanho); só plantas do Estúdio Urbano
      alcaEscala: vegetationScaleHandle(feat) || undefined,
      hachura: feat?.style?.hatch || undefined
    };
  }

  /** Feição do app -> objeto aceito pelo componente (ou null se a geometria é inválida). */
  _toFeicao(feat, layer, entidadeId) {
    if (!feat || !feat.id) return null;
    const geometria = this._geometryOf(feat);
    if (!geometria) return null;

    // Métricas gravadas no app (área, perímetro...) o componente já calcula e mostra no popup
    const propriedades = {};
    for (const [key, value] of Object.entries(feat.properties || {})) {
      if (!HIDDEN_PROPERTIES.has(key) && !key.startsWith('_')) propriedades[key] = value;
    }
    if (feat.name !== undefined) propriedades.name = feat.name;
    // Blocos do kit: o nome do membro é o campo `nome` (a regeração o preserva se o usuário editar)
    const group = isKitBlockType(propriedades.grupo_tipo) ? propriedades.grupo_tipo : null;
    if (group) {
      const limpas = dropLegacyDerived(group, propriedades);
      if (limpas !== propriedades) { for (const k of Object.keys(propriedades)) if (!(k in limpas)) delete propriedades[k]; }
      if (feat.name !== undefined) propriedades.nome = feat.name;
      if (propriedades.grupo_papel === 'mestre' && typeof propriedades.grupo_params === 'string') {
        try {
          const fixed = normalizeLegacyParams(group, JSON.parse(propriedades.grupo_params));
          if (fixed) propriedades.grupo_params = JSON.stringify(fixed);
        } catch { /* parâmetros ilegíveis: o kit usa os padrões */ }
      }
    }
    if (feat.category !== undefined) propriedades.category = feat.category;
    if (feat.description !== undefined) propriedades.description = feat.description;
    if (feat.createdBy !== undefined) propriedades.author = feat.createdBy;
    if (feat.createdAt !== undefined) propriedades.created_at = feat.createdAt;

    const status = GeometryVersionManager.getFeatureStatus(feat);
    const out = {
      id: String(feat.id),
      geometria,
      estilo: this._styleOf(feat, layer),
      propriedades,
      bloqueada: feat.locked === true || layer?.locked === true,
      excluida: this._isDeleted(feat)
    };
    // Oculta (visible:false) ≠ excluída: a feição continua existindo (edição, pares oficial × prévia),
    // só não é desenhada nem selecionada
    if (feat.visible === false) out.oculta = true;
    if (status) out.status = status;
    if (entidadeId) out.entidadeId = entidadeId;
    return out;
  }

  /** Agrupa a geometria oficial e as prévias da mesma coisa (mesmos vínculos do GeometryVersionManager). */
  _computeEntities(features) {
    const parent = new Map();
    const find = (k) => {
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r);
      let cur = k;
      while (parent.get(cur) !== r) { const next = parent.get(cur); parent.set(cur, r); cur = next; }
      return r;
    };
    const union = (a, b) => {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      parent.set(find(a), find(b));
    };

    const versioned = [];
    for (const f of features) {
      if (!GeometryVersionManager.getFeatureStatus(f)) continue;
      versioned.push(f);
      const p = f.properties || {};
      const self = `id:${f.id}`;
      union(self, self);
      for (const link of [p.linkedId, p.officialId, p.previaId, p.parentId]) if (link) union(self, `id:${link}`);
      for (const key of ['codigo', 'id_imovel', 'matricula', 'refId']) if (p[key]) union(self, `${key}:${p[key]}`);
    }

    const groups = new Map();
    for (const f of versioned) {
      const root = find(`id:${f.id}`);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(f);
    }
    const result = new Map();
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const official = members.find(m => GeometryVersionManager.isOfficial(m));
      const entity = String((official || members.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)))[0]).id);
      members.forEach(m => result.set(m.id, entity));
    }
    return result;
  }

  _zIndexFor(index, total) {
    return Z_INDEX_BASE + (total - 1 - index) * Z_INDEX_STEP;
  }

  // ------------------------------------------------------------------------
  // Renderização de feições e camadas
  // ------------------------------------------------------------------------

  /**
   * Sincroniza o componente com a lista do app. Só envia o que mudou (referência da feição,
   * cor/bloqueio da camada ou vínculo oficial × prévia). A camada ainda desconhecida é definida por inteiro;
   * nas demais, todas as mudanças vão em UM `aplicarLote` (uma regravação da camada, só as mudadas convertidas).
   */
  renderFeatures(features, layers) {
    this._features = features ? features.slice() : [];
    this._featureMap = new Map(this._features.map(f => [f.id, f]));
    this._layers = layers || [];
    this._layerMap = new Map(this._layers.map(l => [l.id, l]));
    const entities = this._computeEntities(this._features);

    // ids já aplicados por camada, numa única varredura (antes cada camada varria tudo de novo)
    const appliedByLayer = new Map();
    for (const [id, a] of this._applied) {
      const ids = appliedByLayer.get(a.layerId);
      if (ids) ids.push(id); else appliedByLayer.set(a.layerId, [id]);
    }

    // camadas que deixaram de existir
    const currentLayerIds = new Set(this._layers.map(l => l.id));
    for (const [layerId, ids] of appliedByLayer) {
      if (currentLayerIds.has(layerId)) continue;
      this.host.definirFeicoes(layerId, []);
      this.host.setLayerVisibility(layerId, false);
      for (const id of ids) this._applied.delete(id);
      appliedByLayer.delete(layerId);
    }

    const byLayer = new Map(this._layers.map(l => [l.id, []]));
    for (const f of this._features) {
      if (this._isDeleted(f)) continue;
      const list = byLayer.get(f.layerId);
      if (list) list.push(f);
    }

    const visualLayers = flattenLayersVisualOrder(this._layers);
    const total = visualLayers.length;
    visualLayers.forEach((layer, index) => {
      this._syncLayer(layer, byLayer.get(layer.id) || [], entities, this._zIndexFor(index, total), appliedByLayer.get(layer.id) || []);
    });
    this._syncBlockMoveHandle();
  }

  _syncLayer(layer, list, entities, zIndex, appliedIds = []) {
    const sig = this._layerSignature(layer);
    const options = { nome: layer.name, zIndex, opacidade: layer.opacity !== undefined ? Number(layer.opacity) : 1, interativo: layer.locked !== true };

    const present = new Set(list.map(f => f.id));
    // `appliedIds` foi lido antes do laço de camadas: uma feição que outra camada já assumiu não é "removida" daqui
    const removed = appliedIds.filter(id => !present.has(id) && this._applied.get(id)?.layerId === layer.id);
    const changed = list.filter(f => {
      const a = this._applied.get(f.id);
      return !a || a.layerId !== layer.id || a.ref !== f || a.layerSig !== sig || a.entidadeId !== entities.get(f.id);
    });

    const layerKnown = appliedIds.length > 0;

    if (!layerKnown) {
      const converted = [];
      for (const f of list) {
        const feicao = this._toFeicao(f, layer, entities.get(f.id));
        if (feicao) {
          feicao.camadaId = layer.id;
          converted.push(feicao);
        }
      }
      for (const id of removed) this._applied.delete(id);
      this.host.definirFeicoes(layer.id, converted, options);
      for (const f of list) this._applied.set(f.id, { ref: f, layerId: layer.id, layerSig: sig, entidadeId: entities.get(f.id) });
    } else {
      this._applyLayerOptions(layer.id, options);

      // Feições que vieram de outra camada saem dela (uma regravação por camada de origem)
      const leaving = new Map();
      const adicionar = [];
      for (const f of changed) {
        const previous = this._applied.get(f.id);
        if (previous && previous.layerId !== layer.id) {
          const ids = leaving.get(previous.layerId);
          if (ids) ids.push(f.id); else leaving.set(previous.layerId, [f.id]);
        }
        const feicao = this._toFeicao(f, layer, entities.get(f.id));
        if (!feicao) {
          // geometria que deixou de ser válida: sai do mapa
          if (previous && previous.layerId === layer.id) removed.push(f.id);
          this._applied.delete(f.id);
          continue;
        }
        feicao.camadaId = layer.id;
        adicionar.push(feicao);
        this._applied.set(f.id, { ref: f, layerId: layer.id, layerSig: sig, entidadeId: entities.get(f.id) });
      }
      for (const [fromLayerId, ids] of leaving) this.host.aplicarLote(fromLayerId, { remover: ids });
      for (const id of removed) this._applied.delete(id);

      // adicionar um id existente substitui a feição mantendo a posição (a ordem de empilhamento não muda)
      if (removed.length > 0 || adicionar.length > 0) {
        this.host.aplicarLote(layer.id, { remover: removed, adicionar }, { nome: layer.name });
      }
    }

    this.host.setLayerVisibility(layer.id, this._isLayerEffectivelyVisible(layer.id));
    this.host.getLayerManager().setLayerBlocked(layer.id, layer.locked === true);
  }

  /** Nome, ordem, opacidade e interatividade da camada, sem tocar nas feições. */
  _applyLayerOptions(layerId, options) {
    const lm = this.host.getLayerManager();
    const def = lm.getLayerDef(layerId);
    if (!def) {
      this.host.definirFeicoes(layerId, [], options);
      return;
    }
    if (def.nome !== options.nome) def.nome = options.nome;
    if (def.interativo !== options.interativo) def.interativo = options.interativo;
    if (def.zIndex !== options.zIndex) lm.setLayerZIndex(layerId, options.zIndex);
    if (def.opacidade !== options.opacidade) lm.setLayerOpacity(layerId, options.opacidade);
  }

  /** Envia uma feição ao componente (adiciona ou substitui, trocando de camada se preciso). */
  _pushFeature(feat, layer, entidadeId, sig) {
    const layerId = layer ? layer.id : feat.layerId;
    const previous = this._applied.get(feat.id);
    if (previous && previous.layerId !== layerId) this.host.removerFeicao(previous.layerId, feat.id);

    const feicao = this._toFeicao(feat, layer, entidadeId);
    if (!feicao) {
      if (previous) this.host.removerFeicao(previous.layerId, feat.id);
      this._applied.delete(feat.id);
      return null;
    }
    // adicionarFeicao substitui pelo id: atributos apagados no app não ficam para trás no componente
    this.host.adicionarFeicao(layerId, feicao, layer ? { nome: layer.name } : undefined);
    this._applied.set(feat.id, { ref: feat, layerId, layerSig: sig ?? this._layerSignature(layer), entidadeId });
    return feicao;
  }

  addFeature(feat, layers) {
    return this.updateFeature(feat, layers);
  }

  updateFeature(feat, layers) {
    if (!feat || !feat.id) return;
    if (layers && layers !== this._layers) {
      this._layers = layers;
      this._layerMap = new Map(layers.map(l => [l.id, l]));
    }
    const index = this._features.findIndex(f => f.id === feat.id);
    if (index >= 0) this._features[index] = feat;
    else this._features.push(feat);
    this._featureMap.set(feat.id, feat);

    if (this._isDeleted(feat)) {
      this.removeFeature(feat.id);
      return;
    }
    const layer = this._layerMap.get(feat.layerId);
    const status = GeometryVersionManager.getFeatureStatus(feat);
    if (status || this._applied.get(feat.id)?.entidadeId) {
      // o vínculo oficial × prévia pode mudar para os pares: recalcula e reenvia só o que mudou
      this.renderFeatures(this._features, this._layers);
      return;
    }
    this._pushFeature(feat, layer, undefined);
  }

  removeFeature(featId) {
    const applied = this._applied.get(featId);
    this._featureMap.delete(featId);
    const index = this._features.findIndex(f => f.id === featId);
    if (index >= 0) this._features.splice(index, 1);
    if (applied) {
      this.host.removerFeicao(applied.layerId, featId);
      this._applied.delete(featId);
    }
    this.selectedFeatureIds?.delete(featId);
    if (this.selectedFeatureId === featId) this.selectedFeatureId = null;
  }

  /** Limpa seleções locais de IDs removidos quando a camada inteira já foi sincronizada via `renderFeatures`. */
  pruneDeletedSelection(featIds) {
    if (!featIds) return;
    for (const featId of featIds) {
      this.selectedFeatureIds?.delete(featId);
      if (this.selectedFeatureId === featId) this.selectedFeatureId = null;
    }
  }

  /** Visibilidade efetiva considerando toda a cadeia de camadas pai (`parentId`). */
  _isLayerEffectivelyVisible(layerId) {
    const visited = new Set();
    let cur = this._layerMap.get(layerId);
    while (cur && !visited.has(cur.id)) {
      if (cur.visible === false) return false;
      visited.add(cur.id);
      cur = cur.parentId ? this._layerMap.get(cur.parentId) : null;
    }
    return true;
  }

  /** Retorna `rootId` e todos os IDs das camadas descendentes (`parentId`). */
  _collectDescendantLayerIds(rootId) {
    const result = [];
    const visited = new Set([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const id = queue.shift();
      result.push(id);
      for (const layer of this._layers || []) {
        if (layer && layer.parentId === id && !visited.has(layer.id)) {
          visited.add(layer.id);
          queue.push(layer.id);
        }
      }
    }
    return result;
  }

  setLayerVisibility(layerId, isVisible) {
    const layer = this._layerMap.get(layerId);
    if (layer) layer.visible = isVisible;
    for (const id of this._collectDescendantLayerIds(layerId)) {
      this.host.setLayerVisibility(id, this._isLayerEffectivelyVisible(id));
    }
  }

  setLayerOpacity(layerId, opacity) {
    const layer = this._layerMap.get(layerId);
    if (layer) layer.opacity = opacity;
    this.host.setLayerOpacity(layerId, Number(opacity));
  }

  setLayerColor(layerId, color) {
    const layer = this._layerMap.get(layerId);
    if (!layer) return;
    layer.color = color;
    this.renderFeatures(this._features, this._layers);
  }

  setLayerStroke(layerId, strokeWidth, dashArray) {
    const layer = this._layerMap.get(layerId);
    if (!layer) return;
    if (strokeWidth !== undefined && strokeWidth !== null) layer.strokeWidth = Number(strokeWidth);
    if (dashArray !== undefined && dashArray !== null) layer.dashArray = String(dashArray);
    this.renderFeatures(this._features, this._layers);
  }

  reorderLayers(layers) {
    this._layers = layers || [];
    this._layerMap = new Map(this._layers.map(l => [l.id, l]));
    const lm = this.host.getLayerManager();
    const visualLayers = flattenLayersVisualOrder(this._layers);
    const total = visualLayers.length;
    visualLayers.forEach((layer, index) => lm.setLayerZIndex(layer.id, this._zIndexFor(index, total)));
    lm.ensurePanes?.();
  }

  // ------------------------------------------------------------------------
  // Seleção e popup
  // ------------------------------------------------------------------------

  _ref(id) {
    const feat = this._featureMap.get(id);
    const applied = this._applied.get(id);
    const camadaId = applied?.layerId || feat?.layerId;
    return camadaId ? { camadaId, id: String(id) } : null;
  }

  selectFeature(featureId) {
    if (!featureId) return this.clearSelection();
    this.selectFeatures([featureId]);
  }

  selectFeatures(featureIds = []) {
    const refs = (featureIds || []).map(id => this._ref(id)).filter(Boolean);
    this.host.selecionarFeicoes(refs, false);
    // Seleção vinda de fora (árvore, tabela, atalho) não abre o popup do mapa
    this.host.fecharPopupFeicao();
  }

  toggleFeatureSelection(featureId) {
    const ref = this._ref(featureId);
    if (!ref) return;
    this.host.alternarSelecaoFeicao(ref.camadaId, ref.id);
  }

  clearSelection() {
    this.host.limparSelecaoFeicoes();
    this.host.fecharPopupFeicao();
  }

  getSelectedFeatures() {
    return [...this.selectedFeatureIds].map(id => this._featureMap.get(id)).filter(Boolean);
  }

  closeFeaturePopup() {
    this.host?.fecharPopupFeicao?.();
  }

  setFeaturePopupEnabled(enabled) {
    this.popupEnabled = Boolean(enabled);
    try {
      localStorage.setItem('cm_feature_popup_enabled', String(this.popupEnabled));
    } catch {}
    this._applyPopupMode();
    if (!this.popupEnabled) {
      this.closeFeaturePopup();
    }
    return this.popupEnabled;
  }

  /** "Balão ao clicar" ligado abre ao selecionar; desligado, só por duplo clique ou pedido explícito. */
  _applyPopupMode() {
    if (this.host) this.host.popups = this.popupEnabled ? 'automatico' : 'sob-demanda';
  }

  toggleFeaturePopupEnabled() {
    return this.setFeaturePopupEnabled(!this.popupEnabled);
  }

  /** Liga/desliga todos os rótulos do mapa (kit >= 2.59, atributo `sem-rotulos`); a flag de cada feição não muda. */
  setLabelsVisible(visible) {
    this.labelsVisible = Boolean(visible);
    try {
      localStorage.setItem('cm_labels_visible', String(this.labelsVisible));
    } catch { /* quota/incognito */ }
    this._applyLabelsVisible();
    return this.labelsVisible;
  }

  toggleLabelsVisible() {
    return this.setLabelsVisible(!this.labelsVisible);
  }

  isLabelsVisible() {
    return Boolean(this.labelsVisible);
  }

  _applyLabelsVisible() {
    if (this.host) this.host.rotulosVisiveis = this.labelsVisible;
  }

  isFeaturePopupEnabled() {
    return Boolean(this.popupEnabled);
  }

  // ------------------------------------------------------------------------
  // Qualidade e Desempenho do Canvas (<ui-canvas-cad qualidade="alta|media|baixa">)
  // ------------------------------------------------------------------------

  getQuality() {
    return this.host?.qualidade || this.quality || 'alta';
  }

  setQuality(quality) {
    const q = String(quality || '').toLowerCase().trim();
    const valid = (q === 'media' || q === 'baixa') ? q : 'alta';
    this.quality = valid;
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem('cm_canvas_qualidade', valid); } catch { /* quota/incognito */ }
    }
    if (this.host) {
      this.host.qualidade = valid;
    }
    this.onQualityChange(valid);
    return valid;
  }

  cycleQuality() {
    const seq = ['alta', 'media', 'baixa'];
    const current = this.getQuality();
    const next = seq[(seq.indexOf(current) + 1) % seq.length];
    return this.setQuality(next);
  }

  getQualityProfile() {
    return this.host?.perfilQualidade || null;
  }

  // ------------------------------------------------------------------------
  // Calibração Espacial Unificada (kit >= 3.0.1: datum, fuso UTM, altitude,
  // convenção angular, formato do HUD, tolerâncias de snap/hit e grade UTM)
  // ------------------------------------------------------------------------

  _loadSpatialCalibration(initial) {
    let saved = null;
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem('cm_canvas_calibracao');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') saved = parsed;
        }
      } catch { /* JSON inválido ou modo privado */ }
    }
    if (initial && typeof initial === 'object') {
      return { ...(saved || {}), ...initial };
    }
    return saved;
  }

  _persistSpatialCalibration(calibration) {
    if (typeof localStorage === 'undefined' || !calibration || typeof calibration !== 'object') return;
    try {
      localStorage.setItem('cm_canvas_calibracao', JSON.stringify(calibration));
    } catch { /* quota/incognito */ }
  }

  getSpatialCalibration() {
    if (typeof this.host?.obterCalibracaoEspacial === 'function') {
      const cal = this.host.obterCalibracaoEspacial();
      if (cal && typeof cal === 'object') return { ...cal };
    }
    return this.spatialCalibration ? { ...this.spatialCalibration } : null;
  }

  setSpatialCalibration(partial) {
    if (!partial || typeof partial !== 'object') return this.getSpatialCalibration();
    if (typeof this.host?.definirCalibracaoEspacial === 'function') {
      const applied = this.host.definirCalibracaoEspacial(partial);
      if (applied && typeof applied === 'object') {
        this.spatialCalibration = { ...applied };
        this._persistSpatialCalibration(this.spatialCalibration);
        this.onCalibrationChange(this.getSpatialCalibration());
        return this.getSpatialCalibration();
      }
    }
    this.spatialCalibration = { ...(this.spatialCalibration || {}), ...partial };
    this._persistSpatialCalibration(this.spatialCalibration);
    this.onCalibrationChange(this.getSpatialCalibration());
    return this.getSpatialCalibration();
  }

  resetSpatialCalibration() {
    if (typeof localStorage !== 'undefined') {
      try { localStorage.removeItem('cm_canvas_calibracao'); } catch { /* quota/incognito */ }
    }
    if (typeof this.host?.resetarCalibracaoEspacial === 'function') {
      const applied = this.host.resetarCalibracaoEspacial();
      this.spatialCalibration = applied && typeof applied === 'object' ? { ...applied } : null;
    } else {
      this.spatialCalibration = null;
    }
    this.onCalibrationChange(this.getSpatialCalibration());
    return this.getSpatialCalibration();
  }

  getEffectiveUtmZone() {
    if (this.host && this.host.fusoUtmEfetivo !== undefined) return this.host.fusoUtmEfetivo;
    return this.spatialCalibration?.fusoUtm ?? 'auto';
  }

  openFeaturePopup(featureId) {
    if (!featureId) return;
    const feat = this._featureMap?.get(featureId);
    const ref = this._ref?.(featureId);
    if (!feat || !ref) return;
    if (feat.visible === false) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Forma oculta',
        mensagem: 'Mostre a forma para abrir o balão no mapa.',
        duracao: 2500
      });
      return;
    }
    this._updatePopupMargins?.();
    const alreadyOnlySelected = this.selectedFeatureId === featureId && this.selectedFeatureIds?.size === 1;
    if (!alreadyOnlySelected) {
      this.host?.selecionarFeicoes?.([ref], false);
    }
    this.host?.abrirPopupFeicao?.(ref.camadaId, ref.id);
  }

  // ------------------------------------------------------------------------
  // Ferramentas de desenho
  // ------------------------------------------------------------------------

  get activeTool() { return this._tool; }

  get isDrawing() {
    return this._tool !== 'select' && this.host.nosDesenho > 0;
  }

  /** Compatível com quem só lê `.length`: um item por vértice já colocado. */
  get drawingPoints() {
    return this.isDrawing ? new Array(this.host.nosDesenho).fill(null) : [];
  }

  _drawingLayerId() {
    return this.activeDrawingLayer?.id || this._layers[0]?.id || null;
  }

  /**
   * Estilo de desenho resolvido (barra de cores + camada ativa), fonte única de `_pushDrawingContext`
   * (o que o kit mostra ao desenhar) e de `_shapeStyle` (o que a feição criada guarda).
   * Campo sem valor fica `undefined`; 'none' em traço/preenchimento = não desenhar.
   */
  _drawingStyle() {
    const s = this.activeDrawingStyles || {};
    const layer = this.activeDrawingLayer;
    const isNone = (c) => c === 'none' || c === 'transparent';
    const fillNone = isNone(s.fillColor);
    const strokeNone = isNone(s.strokeColor);
    const has = (v) => v !== undefined && v !== null;
    const width = has(s.strokeWidth) ? Number(s.strokeWidth) : (has(layer?.strokeWidth) ? Number(layer.strokeWidth) : undefined);
    return {
      fillColor: s.fillColor !== undefined ? s.fillColor : layer?.color,
      strokeColor: s.strokeColor,
      fillOpacity: fillNone ? 0 : (s.fillOpacity !== undefined ? Number(s.fillOpacity) : undefined),
      strokeWidth: strokeNone ? 0 : width,
      dash: has(s.strokeDashArray) ? String(s.strokeDashArray) : (layer?.dashArray ? String(layer.dashArray) : '')
    };
  }

  _pushDrawingContext() {
    const layerId = this._drawingLayerId();
    this.host.definirCamadaDesenho(layerId);
    const d = this._drawingStyle();
    const estilo = {};
    if (d.strokeColor !== undefined) estilo.corTraco = d.strokeColor;
    if (d.fillColor !== undefined) estilo.corPreenchimento = d.fillColor;
    if (d.fillOpacity !== undefined) estilo.opacidadePreenchimento = d.fillOpacity;
    if (d.strokeWidth !== undefined) estilo.espessuraTraco = d.strokeWidth;
    if (d.dash) estilo.dashArray = d.dash;
    this.host.definirEstiloDesenho(estilo);
  }

  setTool(tool, startAt = null) {
    if (!tool || tool === 'select') {
      this.host.definirFerramenta(null);
      this._syncToolState('select');
      return;
    }
    const kitTool = TOOL_TO_KIT[tool];
    if (!kitTool) {
      this.host.definirFerramenta(null);
      this._syncToolState('select');
      return;
    }
    this._pushDrawingContext();
    const options = startAt ? { iniciarEm: startAt } : undefined;
    const result = this.host.definirFerramenta(kitTool, options);
    if (!result.ok) {
      // recusada (sem camada, camada bloqueada...): mantém `select` e devolve a barra ao estado real
      this.host.definirFerramenta(null);
      this._tool = 'select';
      this.onToolChange('select');
      return;
    }
    this._syncToolState(tool);
  }

  /** Liga a ferramenta já com o primeiro vértice na coordenada (menu de contexto: "iniciar aqui"). */
  startTool(tool, latlng) {
    if (!latlng) return this.setTool(tool);
    const lat = latlng.lat !== undefined ? latlng.lat : latlng[0];
    const lng = latlng.lng !== undefined ? latlng.lng : latlng[1];
    this.setTool(tool, [lat, lng]);
  }

  notifyToolChange(tool) { this.onToolChange(tool); }

  /** Reinicia a figura em andamento mantendo a ferramenta. */
  resetDrawingState() {
    const tool = this._tool;
    if (tool === 'select') return;
    this.host.definirFerramenta(null);
    this.setTool(tool);
  }

  undoLastVertex() { return this.host.desfazerVerticeDesenho(); }

  clearMeasurement() {
    this.host?.limparMedicao();
  }

  _sanitizeSnapTypes(raw = {}) {
    return sanitizeSnapTypes(raw);
  }

  _loadSnapTypes() {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SNAP_TYPES };
    try {
      const saved = localStorage.getItem(SNAP_STORAGE_KEY);
      if (!saved) return { ...DEFAULT_SNAP_TYPES };
      return this._sanitizeSnapTypes(JSON.parse(saved));
    } catch {
      return { ...DEFAULT_SNAP_TYPES };
    }
  }

  _persistSnapTypes() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(SNAP_STORAGE_KEY, JSON.stringify(this.snapTypes));
    } catch { /* sem armazenamento */ }
  }

  setSnappingEnabled(enabled) {
    this.host.definirSnap(Boolean(enabled));
    this.snappingEnabled = this.host.snapLigado;
    return this.snappingEnabled;
  }

  getSnapTypes() {
    const hostTypes = this.host && typeof this.host.tiposSnap === 'object' ? this.host.tiposSnap : null;
    return this._sanitizeSnapTypes(hostTypes || this.snapTypes);
  }

  setSnapTypes(tipos = {}) {
    const merged = this._sanitizeSnapTypes({ ...this.snapTypes, ...(tipos || {}) });
    this.snapTypes = merged;
    this._persistSnapTypes();
    if (this.host && typeof this.host.definirTiposSnap === 'function') {
      this.host.definirTiposSnap(merged);
    }
    if (typeof this.onSnapTypesChange === 'function') {
      this.onSnapTypesChange({ ...merged });
    }
    return { ...merged };
  }

  setSnapType(tipo, ativo) {
    if (!SNAP_TYPES.includes(tipo)) return this.getSnapTypes();
    const next = { ...this.snapTypes, [tipo]: Boolean(ativo) };
    this.snapTypes = next;
    this._persistSnapTypes();
    if (this.host && typeof this.host.definirTipoSnap === 'function') {
      this.host.definirTipoSnap(tipo, Boolean(ativo));
    } else if (this.host && typeof this.host.definirTiposSnap === 'function') {
      this.host.definirTiposSnap(next);
    }
    if (typeof this.onSnapTypesChange === 'function') {
      this.onSnapTypesChange({ ...next });
    }
    return { ...next };
  }

  setAutoZoomEnabled(enabled) {
    this.autoZoomEnabled = !!enabled;
    try { localStorage.setItem('cm_auto_zoom', String(this.autoZoomEnabled)); } catch { /* sem armazenamento */ }
    return this.autoZoomEnabled;
  }

  toggleSnapping() {
    return this.setSnappingEnabled(!this.host.snapLigado);
  }

  setActiveDrawingLayer(layer) {
    this.activeDrawingLayer = layer;
    if (this._tool !== 'select') this._pushDrawingContext();
  }

  setActiveDrawingStyles(styles) {
    this.activeDrawingStyles = { ...(this.activeDrawingStyles || {}), ...styles };
    if (this._tool !== 'select') this._pushDrawingContext();
  }

  // ------------------------------------------------------------------------
  // Feição desenhada / medida / dividida -> callbacks do app
  // ------------------------------------------------------------------------

  _shapeStyle() {
    const d = this._drawingStyle();
    const isNone = (c) => c === 'none' || c === 'transparent';
    return {
      fillColor: isNone(d.fillColor) ? 'none' : (d.fillColor || '#00E08A'),
      strokeColor: isNone(d.strokeColor) ? 'none' : (d.strokeColor || '#ffffff'),
      fillOpacity: d.fillOpacity !== undefined ? d.fillOpacity : 0.35,
      strokeWidth: d.strokeWidth !== undefined ? d.strokeWidth : 2.5,
      ...(d.dash ? { strokeDashArray: d.dash } : {})
    };
  }

  /** O componente já adicionou a feição na própria camada; o app decide o que fazer (nome, modal, gravação). */
  _handleKitCreated({ camadaId, feicao }) {
    this.host.removerFeicao(camadaId, feicao.id);
    // offset: quem cria a feição do app é `_handleKitOffset` (herda estilo e nome da origem; a ferramenta continua ligada)
    if (this._tool === 'offset') return;
    const g = feicao.geometria;
    const shape = this._shapeStyle();
    const layerId = camadaId;
    let raw = null;

    const primaryFillColor = (shape.fillColor && shape.fillColor !== 'none' && shape.fillColor !== 'transparent')
      ? shape.fillColor
      : shape.strokeColor;

    if (g.tipo === 'Point') {
      raw = {
        type: 'Point', coordinates: g.coordenada, layerId, color: primaryFillColor,
        style: { fillColor: shape.fillColor, strokeColor: shape.strokeColor, fillOpacity: 1, markerSize: 24 }
      };
    } else if (g.tipo === 'LineString') {
      raw = {
        type: 'LineString', coordinates: g.coordenadas, layerId, color: shape.strokeColor,
        style: {
          strokeColor: shape.strokeColor,
          strokeWidth: shape.strokeWidth,
          ...(shape.strokeDashArray ? { strokeDashArray: shape.strokeDashArray } : {})
        }
      };
    } else if (g.tipo === 'Polygon') {
      raw = { type: 'Polygon', coordinates: g.aneis[0], layerId, color: primaryFillColor, style: { ...shape } };
    } else if (g.tipo === 'Circle') {
      raw = { type: 'Circle', coordinates: g.centro, radius: Math.round(g.raioMetros), layerId, color: primaryFillColor, style: { ...shape } };
    } else if (g.tipo === 'Text') {
      raw = {
        type: 'Text', coordinates: g.coordenada, layerId, name: g.texto, properties: { text: g.texto },
        style: { fontSize: 13, textColor: '#ffffff', backgroundColor: 'rgba(15, 23, 42, 0.88)' }
      };
    }
    if (!raw) return;
    if (raw.type === 'Polygon' || raw.type === 'LineString') {
      raw.coordinates = FeatureGeometryUtils.mergeCoincidentVertices(raw.coordinates, raw.type);
      this._storeCurve(raw, g);
    }

    // Regra do GEMINI.md: limpar o desenho, voltar para `select` e só então avisar o app
    const previousTool = this._tool;
    this.host.definirFerramenta(null);
    this._syncToolState('select');
    this.onFeatureCreated(raw);
    // Ferramentas de forma continuam armadas para a próxima figura (texto abre modal: não rearma)
    if (REARM_TOOLS.has(previousTool) && this._tool === 'select') this.setTool(previousTool);
  }

  // ------------------------------------------------------------------------
  // Blocos paramétricos (o kit gera e regera; o app só guarda)
  // ------------------------------------------------------------------------

  /** Insere um bloco registrado. O kit emite `cad-bloco-inserido` e `onBlockChanged` entrega o que persistir. */
  insertBlock(type, { layerId, guide, params, properties, style, groupId } = {}) {
    if (!this.host?.inserirBloco) return { ok: false, motivo: 'sem-suporte' };
    return this.host.inserirBloco(type, {
      camadaId: layerId, guia: guide, parametros: params, propriedades: properties, estilo: style, ...(groupId ? { grupoId: groupId } : {})
    });
  }

  /** Muda parâmetros (ou a guia) de um bloco: o kit regera só o que mudou. */
  editBlock(groupId, { params, guide } = {}) {
    if (!this.host?.editarBloco) return { ok: false, motivo: 'sem-suporte' };
    return this.host.editarBloco(groupId, { ...(params ? { parametros: params } : {}), ...(guide ? { guia: guide } : {}) });
  }

  /** Ponto médio ao longo de uma polilinha `[lat, lng][]` (metade do comprimento acumulado). */
  _polylineMidpoint(coords) {
    if (!Array.isArray(coords) || coords.length === 0) return null;
    if (coords.length === 1) return [coords[0][0], coords[0][1]];
    let total = 0;
    const segs = [];
    for (let i = 1; i < coords.length; i++) {
      const len = Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
      segs.push(len);
      total += len;
    }
    if (total <= 0) return [coords[0][0], coords[0][1]];
    let target = total / 2;
    for (let i = 0; i < segs.length; i++) {
      if (target <= segs[i] || i === segs.length - 1) {
        const t = segs[i] > 0 ? Math.max(0, Math.min(1, target / segs[i])) : 0;
        return [
          coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
          coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t
        ];
      }
      target -= segs[i];
    }
    return [coords[0][0], coords[0][1]];
  }

  _clearBlockMoveHandle() {
    if (this._blockMovePreview && this.map) {
      this.map.removeLayer(this._blockMovePreview);
    }
    this._blockMovePreview = null;
    if (this._blockMoveHandle && this.map) {
      this.map.removeLayer(this._blockMoveHandle);
    }
    this._blockMoveHandle = null;
  }

  /**
   * Exibe uma alça de movimentação no centro da linha do meio-fio quando um bloco
   * `reducao_travessia` está selecionado, permitindo reposicioná-lo facilmente.
   */
  _syncBlockMoveHandle() {
    if (!this.map || typeof L === 'undefined' || typeof L.marker !== 'function' || typeof L.divIcon !== 'function') return;
    if (this._tool !== 'select' || !this.selectedFeatureIds || this.selectedFeatureIds.size === 0) {
      this._clearBlockMoveHandle();
      return;
    }

    let groupId = null;
    for (const id of this.selectedFeatureIds) {
      const f = this._featureMap.get(id);
      const gid = f?.properties?.grupo_id;
      if (!gid || f?.properties?.grupo_tipo !== 'reducao_travessia') {
        this._clearBlockMoveHandle();
        return;
      }
      if (groupId && groupId !== gid) {
        this._clearBlockMoveHandle();
        return;
      }
      groupId = gid;
    }

    const master = (this._features || []).find(
      f => f?.properties?.grupo_id === groupId && f?.properties?.grupo_papel === 'mestre' && f?.type === 'LineString' && !this._isDeleted(f)
    );
    const layer = master ? this._layerMap?.get(master.layerId) : null;
    if (!master || master.locked === true || layer?.locked === true) {
      this._clearBlockMoveHandle();
      return;
    }

    const mid = this._polylineMidpoint(master.coordinates);
    if (!mid) {
      this._clearBlockMoveHandle();
      return;
    }

    this._clearBlockMoveHandle();
    const icon = L.divIcon({
      className: 'cm-block-move-handle',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      html: '<div style="width:24px;height:24px;border-radius:50%;background:#eab308;border:2px solid #0f172a;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;cursor:grab;color:#0f172a;" title="Arraste para mover a redução de travessia"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg></div>'
    });

    const marker = L.marker(mid, { draggable: true, icon, zIndexOffset: 1200, title: 'Arraste para mover a redução de travessia' });
    const origCoords = master.coordinates.map(([lat, lng]) => [lat, lng]);
    let startLatLng = null;

    marker.on('click', (e) => {
      if (e?.originalEvent?.stopPropagation) e.originalEvent.stopPropagation();
    });
    marker.on('dragstart', () => {
      startLatLng = marker.getLatLng();
      if (typeof L.polyline === 'function') {
        this._blockMovePreview = L.polyline(origCoords, {
          color: '#eab308', weight: 2, dashArray: '4, 4', opacity: 0.9, interactive: false
        }).addTo(this.map);
      }
    });
    marker.on('drag', () => {
      if (!startLatLng || !this._blockMovePreview) return;
      const cur = marker.getLatLng();
      const dLat = cur.lat - startLatLng.lat;
      const dLng = cur.lng - startLatLng.lng;
      this._blockMovePreview.setLatLngs(origCoords.map(([lat, lng]) => [lat + dLat, lng + dLng]));
    });
    marker.on('dragend', () => {
      if (this._blockMovePreview && this.map) {
        this.map.removeLayer(this._blockMovePreview);
      }
      this._blockMovePreview = null;
      if (!startLatLng) return;
      const end = marker.getLatLng();
      const dLat = end.lat - startLatLng.lat;
      const dLng = end.lng - startLatLng.lng;
      startLatLng = null;
      if (Math.abs(dLat) > 1e-9 || Math.abs(dLng) > 1e-9) {
        const movedCoords = origCoords.map(([lat, lng]) => [lat + dLat, lng + dLng]);
        this.onBlockMoved({
          groupId,
          type: 'reducao_travessia',
          guide: { tipo: 'LineString', coordenadas: movedCoords }
        });
      }
    });

    marker.addTo(this.map);
    this._blockMoveHandle = marker;
  }

  /** Feição do componente -> feição do app (mantém o que só o app conhece: bloqueio, autoria, campos ocultos). */
  _fromFeicao(feicao, original = null) {
    const g = feicao.geometria;
    const coordinates = this._coordinatesOf(feicao);
    if (!coordinates) return null;
    const p = feicao.propriedades || {};
    const { nome, name, category, description, author, created_at: createdAt, ...rest } = p;
    const e = feicao.estilo || {};
    // O que o app enviou ao kit (já resolvido: tracejado escalado, cor padrão do polígono, espessura da camada...).
    // Só grava de volta o que o kit realmente mudou: senão o padrão derivado vira estilo da feição
    // (ex.: tracejado escalado 2x seria escalado de novo a cada ida e volta).
    const sent = original ? this._styleOf(original, (this._layers || []).find(l => l.id === original.layerId)) : null;
    const pick = (obj) => Object.fromEntries(Object.entries(obj).filter(([k, v]) => v !== undefined && !(sent && sent[k] === v)));
    const changed = pick({
      corTraco: e.corTraco, espessuraTraco: e.espessuraTraco, corPreenchimento: e.corPreenchimento, opacidadePreenchimento: e.opacidadePreenchimento,
      dashArray: e.dashArray, dashMetros: e.dashMetros, espessuraMetros: e.espessuraMetros, mostrarRotulo: e.mostrarRotulo, campoRotulo: e.campoRotulo,
      icone: e.icone, tamanhoIcone: e.tamanhoIcone, rotacaoIcone: e.rotacaoIcone
    });
    const APP_KEY = {
      corTraco: 'strokeColor', espessuraTraco: 'strokeWidth', corPreenchimento: 'fillColor', opacidadePreenchimento: 'fillOpacity',
      dashArray: 'strokeDashArray', dashMetros: 'strokeDashMeters', espessuraMetros: 'strokeWidthMeters', mostrarRotulo: 'showLabel', campoRotulo: 'labelField',
      icone: 'markerIcon', tamanhoIcone: 'markerSize', rotacaoIcone: 'markerRotation'
    };
    const style = {
      ...(original?.style || {}),
      ...Object.fromEntries(Object.entries(changed).map(([k, v]) => [APP_KEY[k], v]))
    };
    const kept = {};
    for (const [key, value] of Object.entries(original?.properties || {})) {
      if (HIDDEN_PROPERTIES.has(key) || key.startsWith('_')) kept[key] = value;
    }
    const out = {
      ...(original || {}),
      id: feicao.id,
      layerId: feicao.camadaId,
      type: g.tipo,
      coordinates,
      name: nome ?? name ?? original?.name ?? '',
      category: category ?? original?.category,
      color: e.corPreenchimento || e.corTraco || original?.color,
      style,
      properties: { ...kept, ...rest },
      createdAt: original?.createdAt || createdAt || new Date().toISOString()
    };
    if (description !== undefined) out.description = description;
    if (out.type === 'Polygon' || out.type === 'LineString') {
      out.properties = { ...out.properties, ...FeatureGeometryUtils.computeMetricProperties(out) };
    }
    return out;
  }

  /** O kit gravou/regerou/explodiu um bloco: devolve ao app as feições do grupo para ele persistir. */
  _handleKitBlock(detail) {
    try {
      const bloco = this.host.obterBloco(detail.grupoId);
      if (!bloco) return;
      const features = [bloco.mestre, ...bloco.membros]
        .filter(Boolean)
        .map(f => this._fromFeicao(f, this.resolveFeature?.(f.id) || this._featureMap.get(f.id)))
        .filter(Boolean);
      const removedIds = (detail.removidasIds || []).map(String);
      this.onBlockChanged({ type: detail.tipo, groupId: detail.grupoId, features, removedIds, event: detail });
    } catch (err) {
      console.warn('[CanvasMapEngine] falha ao sincronizar bloco:', err);
    }
  }

  _handleKitMeasure(info) {
    const coords = (info?.pontos || []).map(p => [p[0], p[1]]);
    if (coords.length < 2) return;

    const isArea = info.tipo === 'area';
    // Fonte única geodésica (GRS80): FeatureGeometryUtils
    const lengthM = FeatureGeometryUtils.calculatePolylineLength(coords);
    const segments = FeatureGeometryUtils.calculateSegments(coords, isArea);
    const areaM2 = (isArea || coords.length >= 3) ? FeatureGeometryUtils.calculatePolygonArea(coords) : 0;
    const perimeterM = (isArea || coords.length >= 3) ? FeatureGeometryUtils.calculatePolygonPerimeter(coords) : lengthM;

    // Medição GIS efêmera: não cria feição permanente no desenho e mantém o overlay temporário
    // visível no mapa até nova medição, limpeza explícita ou saída da ferramenta.
    this.onMeasurement({
      mode: isArea ? 'area' : 'distance',
      coords,
      lengthM,
      perimeterM,
      areaM2,
      segments
    });
  }

  /** Offset do componente: a feição dele é descartada e o app cria a própria, a partir da origem. A ferramenta continua ligada. */
  _handleKitOffset({ origem, criada, lado, metros, origemApagada }) {
    this.host.removerFeicao(criada.camadaId, criada.id);
    const origin = this._featureMap.get(origem.id);
    const coordinates = this._coordinatesOf(criada);
    if (origin && coordinates && typeof this.onFeatureOffset === 'function') {
      // curva de Bézier e raio do círculo vêm do componente: sem eles o offset virava uma polilinha de segmentos retos
      const probe = { coordinates, properties: {} };
      this._storeCurve(probe, criada.geometria);
      const curve = probe.properties?._curve || null;
      const radius = criada.geometria.tipo === 'Circle' ? Math.round(criada.geometria.raioMetros * 100) / 100 : undefined;
      this.onFeatureOffset({ origin, coordinates, curve, radius, distance: metros, side: lado, originRemoved: !!origemApagada });
    }
  }

  _handleKitSplit({ origem, partes }) {
    // As partes criadas pelo componente são descartadas: o app gera as próprias feições (ids, nomes, gravação)
    partes.forEach(p => this.host.removerFeicao(p.camadaId, p.id));
    const target = this._featureMap.get(origem.id);
    // todas as partes, com furos (o app recalcula as métricas de cada uma)
    const polygons = partes.map(p => this._coordinatesOf(p)).filter(Boolean);
    this.host.definirFerramenta(null);
    this._syncToolState('select');
    if (target && typeof this.onFeatureSplit === 'function') this.onFeatureSplit(target, polygons, null);
  }

  /** Geometria do componente -> coordenadas no formato do app. */
  _coordinatesOf(feicao) {
    const g = feicao.geometria;
    switch (g.tipo) {
      case 'Point':
      case 'Text': return g.coordenada;
      case 'Circle': return g.centro;
      case 'LineString': return g.coordenadas;
      case 'Polygon': return g.aneis.length === 1 ? g.aneis[0] : g.aneis;
      default: return null;
    }
  }

  _handleKitUpdated({ feicao }) {
    const original = this._featureMap.get(feicao.id);
    if (!original) return;
    const coordinates = this._coordinatesOf(feicao);
    if (!coordinates) return;
    const updated = { ...original, coordinates };
    // vértice arrastado exatamente sobre o vizinho vira um só (a forma fecha); o app devolve a geometria ao componente
    if (updated.type === 'Polygon' || updated.type === 'LineString') {
      updated.coordinates = FeatureGeometryUtils.mergeCoincidentVertices(coordinates, updated.type);
      this._storeCurve(updated, feicao.geometria);
    }
    // a alça de borda do círculo muda o raio, não as coordenadas
    if (feicao.geometria.tipo === 'Circle') updated.radius = Math.round(feicao.geometria.raioMetros * 100) / 100;
    if (this._vertexCallback && this.host.editandoVertices) this._vertexCallback(updated);
    else this.onFeatureUpdated(updated);
  }

  /**
   * Resultado das ferramentas de edição do componente: devolve ao app, de uma vez só, as feições alteradas e as
   * novas (cópias, partes aparadas, arco da concordância), herdando tudo o que o componente não mexeu.
   */
  _handleKitTransform(operacao, feicoes = []) {
    const updated = [];
    const created = [];
    const rejected = [];
    for (const feicao of feicoes) {
      const original = this._featureMap.get(feicao.id);
      // o componente nomeia as novas a partir da origem: <id>-copia, -parte2, -canto, -m1 (+ _2 se repetir)
      const source = original || this._featureMap.get(String(feicao.id).replace(/-(copia|parte\d+|canto|m\d+)(_\d+)?$/, ''));
      if (!original) this.host.removerFeicao(feicao.camadaId, feicao.id);
      if (!source) continue;
      // linha de várias partes: o componente só recebe a primeira, então gravar o retorno apagaria as outras
      if (source.type === 'LineString' && Array.isArray(source.coordinates?.[0]?.[0])) {
        rejected.push(source);
        continue;
      }
      const next = this._fromTransform(source, feicao);
      if (next) (original ? updated : created).push(next);
    }
    for (const feat of rejected) {
      this._applied.delete(feat.id);
      this.updateFeature(feat);
    }
    if (updated.length > 0 || created.length > 0) this.onFeaturesTransformed({ operacao, updated, created });
  }

  _fromTransform(source, feicao) {
    const g = feicao.geometria;
    const coordinates = this._coordinatesOf(feicao);
    if (!coordinates) return null;
    const out = {
      ...source,
      layerId: feicao.camadaId,
      type: g.tipo,
      coordinates,
      style: { ...(source.style || {}) },
      properties: { ...(source.properties || {}) }
    };
    if (this._featureMap.get(feicao.id) !== source) {
      out.id = `feat-cad-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      out.createdAt = new Date().toISOString();
    }
    const hatch = feicao.estilo?.hachura;
    if (hatch) out.style.hatch = { ...hatch };
    else delete out.style.hatch;
    if (g.tipo === 'Circle') out.radius = Math.round(g.raioMetros * 100) / 100;
    if (g.tipo === 'Polygon' || g.tipo === 'LineString') {
      // aparar um polígono o transforma em linha: as métricas de área deixam de valer
      for (const key of ['Área (ha)', 'Área (m²)', 'Perímetro', 'Extensão']) delete out.properties[key];
      this._storeCurve(out, g);
      Object.assign(out.properties, FeatureGeometryUtils.computeMetricProperties(out));
    }
    return out;
  }

  // ------------------------------------------------------------------------
  // Edição de vértices
  // ------------------------------------------------------------------------

  startVertexEditing(feature, onUpdated) {
    if (!feature || feature.locked) return;
    this._vertexCallback = onUpdated || null;
    const ref = this._ref(feature.id);
    if (!ref) return;
    const result = this.host.editarVertices(ref.camadaId, ref.id);
    if (!result.ok) this._vertexCallback = null;
  }

  stopVertexEditing() {
    this._vertexCallback = null;
    this.host.pararEdicaoVertices();
  }

  // ------------------------------------------------------------------------
  // Câmera
  // ------------------------------------------------------------------------

  zoomToFeature(featureId) {
    const feat = this._featureMap.get(featureId);
    if (!feat) return;
    const layer = this._layerMap.get(feat.layerId);
    if (layer && layer.visible === false) {
      layer.visible = true;
      this.setLayerVisibility(feat.layerId, true);
    }
    if (feat.visible === false) {
      feat.visible = true;
      this.updateFeature(feat);
    }
    const ref = this._ref(featureId);
    if (ref) this.host.zoomParaFeicao(ref.camadaId, ref.id);
  }

  /**
   * Traz a feição para a tela só se ela estiver fora da vista, sem mexer no zoom.
   * Usado ao selecionar pela tabela/teclado, para não "pular" o mapa a cada seleção.
   */
  revealFeature(featureId) {
    if (!this.autoZoomEnabled) return;
    const feat = this._featureMap.get(featureId);
    const b = feat && SpatialIndex.computeBounds(feat);
    if (!b || !this.map) return;
    const center = L.latLng((b.minLat + b.maxLat) / 2, (b.minLng + b.maxLng) / 2);
    if (this.map.getBounds().contains(center)) return;
    this.map.panTo(center, { animate: true, duration: 0.3 });
  }

  zoomToFeatures(features = []) {
    if (!features || features.length === 0) return;
    if (features.length === 1) return this.zoomToFeature(features[0].id);
    const refs = features.map(f => this._ref(f.id)).filter(Boolean);
    if (refs.length) this.host.zoomParaFeicoes(refs);
  }

  _computeFitPadding() {
    const BASE = 48;
    const GAP = 20;
    const MIN_VIEW = 80;
    const fallback = { paddingTopLeft: [BASE, BASE], paddingBottomRight: [BASE, BASE] };
    if (!this.map || typeof document === 'undefined') return fallback;

    const container = this.map.getContainer?.();
    if (!container || typeof container.getBoundingClientRect !== 'function') return fallback;
    const mapRect = container.getBoundingClientRect();
    if (!mapRect.width || !mapRect.height) return fallback;

    let left = BASE;
    let top = BASE;
    let right = BASE;
    let bottom = BASE;

    const isVisible = (el) => {
      if (!el || el.hidden || el.classList?.contains('collapsed')) return false;
      const r = el.getBoundingClientRect?.();
      return Boolean(r && r.width > 0 && r.height > 0);
    };

    const toolbar = document.querySelector('.cm-drawing-toolbar-wrapper');
    if (isVisible(toolbar)) {
      const r = toolbar.getBoundingClientRect();
      if (r.right > mapRect.left && r.left < mapRect.left + mapRect.width * 0.45) {
        left = Math.max(left, Math.round(r.right - mapRect.left + GAP));
      }
    }

    const sidebar = document.getElementById('cm-sidebar-panel');
    if (isVisible(sidebar)) {
      const r = sidebar.getBoundingClientRect();
      if (r.left < mapRect.right && r.right > mapRect.right - mapRect.width * 0.55) {
        right = Math.max(right, Math.round(mapRect.right - r.left + GAP));
      }
    }

    const table = document.getElementById('cm-bottom-table-wrapper');
    if (table && !table.hidden && typeof table.getBoundingClientRect === 'function') {
      const r = table.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top < mapRect.bottom && r.bottom > mapRect.top) {
        bottom = Math.max(bottom, Math.round(mapRect.bottom - r.top + GAP));
      }
    }

    const maxX = Math.max(0, mapRect.width - MIN_VIEW);
    if (left + right > maxX) {
      const scale = maxX / (left + right);
      left = Math.floor(left * scale);
      right = Math.floor(right * scale);
    }

    const maxY = Math.max(0, mapRect.height - MIN_VIEW);
    if (top + bottom > maxY) {
      const scale = maxY / (top + bottom);
      top = Math.floor(top * scale);
      bottom = Math.floor(bottom * scale);
    }

    return {
      paddingTopLeft: [left, top],
      paddingBottomRight: [right, bottom]
    };
  }

  _computeVisibleBounds() {
    let minLat = Infinity;
    let minLng = Infinity;
    let maxLat = -Infinity;
    let maxLng = -Infinity;

    for (const feat of this._featureMap.values()) {
      if (!feat || feat.is_deleted || feat._deleted || feat.deleted_at) continue;
      if (feat.visible === false) continue;
      const layerId = feat.layerId || feat.layer_id;
      const layer = layerId ? this._layerMap.get(layerId) : null;
      if (layer && layer.visible === false) continue;
      const b = SpatialIndex.computeBounds(feat);
      if (!b) continue;
      if (b.minLat < minLat) minLat = b.minLat;
      if (b.minLng < minLng) minLng = b.minLng;
      if (b.maxLat > maxLat) maxLat = b.maxLat;
      if (b.maxLng > maxLng) maxLng = b.maxLng;
    }

    if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;
    return [[minLat, minLng], [maxLat, maxLng]];
  }

  fitAllFeatures() {
    if (!this.map) return Boolean(this.host?.ajustarTudo?.());
    const bounds = this._computeVisibleBounds();
    if (!bounds) return false;
    const [[minLat, minLng], [maxLat, maxLng]] = bounds;
    const { paddingTopLeft, paddingBottomRight } = this._computeFitPadding();
    const isSinglePoint = minLat === maxLat && minLng === maxLng;
    this.map.fitBounds(bounds, {
      paddingTopLeft,
      paddingBottomRight,
      maxZoom: isSinglePoint ? Math.max(this.map.getZoom(), 17) : 18
    });
    return true;
  }

  fitLayer(layerId) {
    const layer = this._layerMap.get(layerId);
    if (layer && layer.visible === false) {
      layer.visible = true;
      this.setLayerVisibility(layerId, true);
    }
    this.host.ajustarCamada(layerId);
  }

  // ------------------------------------------------------------------------
  // Versões de geometria (oficial × prévia)
  // ------------------------------------------------------------------------

  setGlobalShowPreviews(showPreviews) {
    this.showPreviewGeometries = Boolean(showPreviews);
    this.host.definirPreviasGlobais(this.showPreviewGeometries);
  }

  toggleIndividualPreview(featureId) {
    const ref = this._ref(featureId);
    if (!ref) return false;
    const active = this.host.alternarPrevia(ref.camadaId, ref.id);
    if (active) this.individualPreviewToggles.add(featureId);
    else this.individualPreviewToggles.delete(featureId);
    return Boolean(active);
  }

  isFeaturePreviewActive(feat) {
    if (!feat) return false;
    if (this.showPreviewGeometries) return true;
    const ref = this._ref(feat.id);
    return ref ? this.host.previaSolicitada(ref.camadaId, ref.id) : false;
  }

  // ------------------------------------------------------------------------
  // Cálculos geodésicos (sem mapa)
  // ------------------------------------------------------------------------

  calculateDistance(p1, p2) { return FeatureGeometryUtils.calculateDistance(p1, p2); }
  calculatePolylineLength(coords) { return FeatureGeometryUtils.calculatePolylineLength(coords); }
  calculatePolygonArea(coords) { return FeatureGeometryUtils.calculatePolygonArea(coords); }
  calculateBearing(p1, p2) { return FeatureGeometryUtils.calculateBearing(p1, p2); }
  calculateSegments(coords, isClosed = false) { return FeatureGeometryUtils.calculateSegments(coords, isClosed); }

  // ------------------------------------------------------------------------
  // Colaboração
  // ------------------------------------------------------------------------

  updateRemoteCursor(user, latlng) {
    if (!user || !latlng || isNaN(latlng[0]) || isNaN(latlng[1])) return;
    this._remoteCursors.add(user.id);
    this.host.atualizarCursorRemoto({ id: String(user.id), nome: user.name || 'Colaborador', cor: user.color }, latlng);
  }

  removeRemoteCursor(userId) {
    this._remoteCursors.delete(userId);
    this.host.removerCursorRemoto(String(userId));
  }

  // ------------------------------------------------------------------------
  // Ciclo de vida
  // ------------------------------------------------------------------------

  destroy() {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    if (this._cursorRaf) {
      cancelAnimationFrame(this._cursorRaf);
      this._cursorRaf = null;
    }
    this._disposers.forEach(dispose => dispose());
    this._disposers = [];
    this._clearBlockMoveHandle();

    if (this.currentBaseLayer && this.map) {
      this.map.removeLayer(this.currentBaseLayer);
      this.currentBaseLayer = null;
    }
    this.baseLayers = {};

    const host = this.host;
    this.host = null;
    this.map = null;
    this._applied.clear();
    this._featureMap.clear();
    this._features = [];
    this._vertexHud?.destroy();
    this._vertexHud = null;
    CanvasHost.dispose(host);
  }
}
