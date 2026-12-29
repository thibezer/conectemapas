/* ==========================================================================
   ConecteMapas - PrintViewResolver
   Responsabilidade Única: vista de um mapa da prancha no padrão Revit. Decide, para
   cada feição, se ela aparece e com que gráficos, a partir do estilo do projeto e
   dos ajustes da vista. Puro (sem DOM), usado pela tela, pelo exportador e pela legenda.

   Gráficos, do mais fraco ao mais forte (campo a campo):
     estilo do projeto (FeatureStyle) → camada na vista → filtros (o de cima vence)
     → feição na vista. Meio-tom por último, sobre a cor final.
   Visibilidade: qualquer nível que oculta, oculta. A feição na vista pode reexibir
   o que um filtro escondeu, mas não o que a camada desligou.
   ========================================================================== */

import { FeatureStyle, PX_TO_MM } from '../../services/FeatureStyle.js';
import { FeatureQuery } from '../../services/FeatureQuery.js';
import { FeatureGeometryUtils } from '../../services/MapEngine/FeatureGeometryUtils.js';
import { BasemapCatalog } from '../../services/BasemapCatalog.js';
import { PrintViewTemplates } from './PrintViewTemplates.js';
import { PrintFonts } from './PrintFonts.js';

/** Série ISO de penas (mm) oferecida na interface */
export const PEN_WIDTHS_MM = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4];

/** Padrões de linha em múltiplos da espessura (com mínimo em mm) */
export const LINE_PATTERNS = {
  continuo: { label: 'Contínuo', dashMm: null },
  tracejado: { label: 'Tracejado', dashMm: [3, 1.5] },
  'tracejado-longo': { label: 'Tracejado longo', dashMm: [6, 2] },
  pontilhado: { label: 'Pontilhado', dashMm: [0.01, 1] },
  'traco-ponto': { label: 'Traço-ponto', dashMm: [4, 1, 0.01, 1] }
};

export const FILL_PATTERNS = {
  solido: 'Sólido',
  nenhum: 'Sem preenchimento',
  hachura: 'Hachura diagonal',
  'hachura-inversa': 'Hachura diagonal inversa',
  'hachura-cruzada': 'Hachura cruzada',
  horizontal: 'Linhas horizontais',
  vertical: 'Linhas verticais',
  quadriculado: 'Quadriculado',
  pontos: 'Pontos'
};

/** Hachura: ângulo (graus, anti-horário, 0 = horizontal) de cada padrão e se tem 2ª direção (+90°) */
export const HATCH_DEFAULTS = {
  hachura: { angle: 45, cross: false },
  'hachura-inversa': { angle: 135, cross: false },
  'hachura-cruzada': { angle: 45, cross: true },
  horizontal: { angle: 0, cross: false },
  vertical: { angle: 90, cross: false },
  quadriculado: { angle: 0, cross: true },
  pontos: { angle: 0, cross: false }
};
export const HATCH_SPACING_MM = { min: 0.4, max: 20, default: 1.5 };
export const HATCH_WIDTH_MM = { min: 0.05, max: 2, default: 0.13 };

/** Mesclagem da camada sobre o que está embaixo (fundo e camadas de baixo) */
export const BLEND_MODES = {
  normal: { label: 'Normal', op: 'source-over', css: 'normal' },
  multiply: { label: 'Multiplicar', op: 'multiply', css: 'multiply' },
  screen: { label: 'Tela', op: 'screen', css: 'screen' },
  overlay: { label: 'Sobrepor', op: 'overlay', css: 'overlay' },
  darken: { label: 'Escurecer', op: 'darken', css: 'darken' },
  lighten: { label: 'Clarear', op: 'lighten', css: 'lighten' }
};

/** Símbolos aplicados ao longo da linha (ou do contorno do polígono) */
export const LINE_DECORS = {
  nenhum: 'Nenhum',
  tracos: 'Travessas (ferrovia, cerca)',
  dentes: 'Dentes (fortificação)'
};

/** Ícones de ponto (desenhados em PrintMapRenderer.drawPointIcon) */
export const POINT_ICONS = {
  circulo: 'Círculo',
  quadrado: 'Quadrado',
  triangulo: 'Triângulo',
  losango: 'Losango',
  estrela: 'Estrela',
  cruz: 'Cruz',
  x: 'X',
  pino: 'Marcador',
  forte: 'Forte (pentágono)',
  ponte: 'Ponte',
  onibus: 'Ônibus',
  gota: 'Gota (água)'
};

const clampNum = (v, min, max, fb) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
};

/** Seções que um modelo de vista pode controlar */
export const TEMPLATE_SECTIONS = {
  layers: 'Camadas (visibilidade, gráficos e escala)',
  labels: 'Rótulos',
  filters: 'Filtros',
  basemap: 'Mapa de fundo'
};

export const DEFAULT_LABEL = { show: false, text: '{name}', sizePt: 7, color: '#111111', halo: true, font: 'sans', bold: false, curved: false };

/** Tamanho do texto do mapa principal (px) -> pt no papel */
const PX_TO_PT = 0.6;
/** Tracejado do mapa principal ("6, 4" em px) -> mm */
const DASH_PX_TO_MM = 0.3;

const isDeleted = (f) => Boolean(f?.is_deleted || f?._deleted || f?.deleted_at);
const has = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

export const PrintViewResolver = {
  /** Vista vazia (tudo segue o projeto) */
  emptyView() {
    return { templateId: null, followProject: false, layers: {}, layerDefaults: {}, labels: {}, labelDefaults: {}, filters: [], elements: {} };
  },

  /**
   * Vista do item (`item.viewConfig`; `item.view` é o enquadramento centro/zoom do mapa),
   * criando a estrutura se faltar (itens antigos espelham o projeto até a 1ª edição)
   */
  ensureView(item) {
    if (!item.viewConfig || typeof item.viewConfig !== 'object') {
      item.viewConfig = { ...this.emptyView(), followProject: true };
    }
    const v = item.viewConfig;
    // Mapas (id -> ajuste) precisam ser objetos: uma lista aqui perderia as chaves ao gravar
    const asMap = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
    v.layers = asMap(v.layers);
    v.labels = asMap(v.labels);
    v.layerDefaults = asMap(v.layerDefaults);
    v.labelDefaults = asMap(v.labelDefaults);
    v.filters = Array.isArray(v.filters) ? v.filters : [];
    v.elements = asMap(v.elements);
    return v;
  },

  /**
   * Primeira edição de uma vista que ainda espelha o projeto: fotografa a visibilidade
   * atual do projeto como ajustes e passa a ser independente.
   */
  detachFromProject(item, layers, features) {
    const v = this.ensureView(item);
    if (!v.followProject) return false;
    (layers || []).forEach(l => {
      if (l.visible === false) v.layers[l.id] = { ...(v.layers[l.id] || {}), visible: false };
    });
    (features || []).forEach(f => {
      if (f.visible === false && !isDeleted(f)) v.elements[f.id] = { ...(v.elements[f.id] || {}), visible: false };
    });
    v.followProject = false;
    return true;
  },

  /** Vista efetiva: as seções incluídas no modelo vêm dele; as demais, do próprio item */
  effectiveView(item, library) {
    const own = item?.viewConfig && typeof item.viewConfig === 'object' ? item.viewConfig : { ...this.emptyView(), followProject: true };
    // Modelo vinculado (do projeto ou pronto); excluído = volta a valer o item
    const tpl = PrintViewTemplates.find(library, own.templateId);
    const pick = (section, fallback) => {
      if (tpl && tpl.include?.[section]) return tpl.view?.[section] ?? fallback;
      return own[section] ?? fallback;
    };
    return {
      template: tpl || null,
      followProject: tpl ? false : own.followProject === true,
      basemap: tpl?.include?.basemap ? BasemapCatalog.normalize(tpl.view?.basemap) : BasemapCatalog.normalize(item?.basemap),
      layers: pick('layers', {}) || {},
      // "Todas as camadas" e "todos os rótulos" seguem a seção das camadas e dos rótulos
      layerDefaults: (tpl && tpl.include?.layers ? tpl.view?.layerDefaults : own.layerDefaults) || {},
      labels: pick('labels', {}) || {},
      labelDefaults: (tpl && tpl.include?.labels ? tpl.view?.labelDefaults : own.labelDefaults) || {},
      filters: pick('filters', []) || [],
      elements: own.elements || {}
    };
  },

  /** A seção está travada por um modelo de vista? */
  isLockedByTemplate(item, library, section) {
    const id = item?.viewConfig?.templateId;
    if (!id) return false;
    return Boolean(PrintViewTemplates.find(library, id)?.include?.[section]);
  },

  /** A camada aparece nesta escala (faixa 1:min … 1:max; 0/vazio = sem limite) */
  inScaleRange(layerOverride, scale) {
    if (!layerOverride || !(scale > 0)) return true;
    const min = Number(layerOverride.minScale) || 0;
    const max = Number(layerOverride.maxScale) || 0;
    if (min && scale < min) return false;
    if (max && scale > max) return false;
    return true;
  },

  /**
   * Prepara a resolução de uma vista: casa cada filtro ativo uma vez (Set de ids).
   * `scale` = denominador da escala do mapa.
   */
  prepare(view, { features = [], layers = [], library = null, scale = 0 } = {}) {
    const filterDefs = new Map((library?.filters || []).map(f => [f.id, f]));
    const active = [];
    (view.filters || []).forEach(entry => {
      if (!entry || entry.enabled === false) return;
      const def = filterDefs.get(entry.filterId);
      if (!def) return; // filtro excluído da biblioteca: ignorado
      const scoped = Array.isArray(def.layerIds) && def.layerIds.length
        ? features.filter(f => def.layerIds.includes(f.layerId))
        : features;
      let ids;
      try {
        // Sem critérios, o filtro pega todas as feições das camadas dele (como no Revit)
        ids = new Set(FeatureQuery.run(scoped, def.query || null, { layers }).ids.map(String));
      } catch (e) {
        ids = new Set();
      }
      active.push({ entry, def, ids });
    });
    return {
      view,
      scale,
      layersById: new Map(layers.map(l => [l.id, l])),
      // Ordem da lista = prioridade: o filtro do topo é aplicado por último (vence)
      filters: active
    };
  },

  /** Ajustes que valem para a feição, do mais fraco ao mais forte */
  overridesFor(feat, ctx) {
    const { view } = ctx;
    const out = [];
    if (view.layerDefaults) out.push(view.layerDefaults);
    const layerOv = view.layers?.[feat.layerId];
    if (layerOv) out.push(layerOv);
    for (let i = ctx.filters.length - 1; i >= 0; i--) {
      if (ctx.filters[i].ids.has(String(feat.id))) out.push(ctx.filters[i].entry);
    }
    const el = view.elements?.[feat.id];
    if (el) out.push(el);
    return out;
  },

  /** A feição aparece nesta vista? */
  isVisible(feat, ctx) {
    if (!feat || isDeleted(feat)) return false;
    return this.hiddenReason(feat, ctx) === null;
  },

  /**
   * Por que a feição não aparece na vista: 'project' (espelho do mapa principal), 'layer',
   * 'scale', 'element' ou 'filter'; null = aparece. Usado por "Revelar ocultos".
   */
  hiddenReason(feat, ctx) {
    const { view } = ctx;
    const layer = ctx.layersById.get(feat.layerId);
    if (view.followProject) {
      if (layer?.visible === false || feat.visible === false) return 'project';
    }
    const layerOv = view.layers?.[feat.layerId];
    const layerVisible = (layerOv && has(layerOv, 'visible'))
      ? layerOv.visible
      : view.layerDefaults?.visible;
    if (layerVisible === false) return 'layer';
    const effLayerOv = (view.layerDefaults || layerOv)
      ? { ...(view.layerDefaults || {}), ...(layerOv || {}) }
      : null;
    if (!this.inScaleRange(effLayerOv, ctx.scale)) return 'scale';

    const el = view.elements?.[feat.id];
    if (el && has(el, 'visible')) return el.visible !== false ? null : 'element';

    for (const f of ctx.filters) {
      if (!f.ids.has(String(feat.id))) continue;
      if (has(f.entry, 'visible')) return f.entry.visible === false ? 'filter' : null;
    }
    return null;
  },

  /**
   * Isolar/ocultar temporário (só na tela, não é salvo nem exportado):
   * { isolateLayers, hideLayers, isolateFeatures, hideFeatures } (Sets de ids)
   */
  hiddenByTemp(feat, temp) {
    if (!temp) return false;
    const id = String(feat.id);
    if (temp.hideFeatures?.has(id) || temp.hideLayers?.has(String(feat.layerId))) return true;
    if (temp.isolateFeatures?.size && !temp.isolateFeatures.has(id)) return true;
    if (temp.isolateLayers?.size && !temp.isolateLayers.has(String(feat.layerId))) return true;
    return false;
  },

  /** Gráfico de "Revelar ocultos" (magenta, como no Revit) */
  revealGraphics(g) {
    g.stroke.color = '#ff00ff';
    g.stroke.widthMm = Math.max(0.25, g.stroke.widthMm);
    g.stroke.dashMm = [1.5, 1];
    g.fill.color = '#ff00ff';
    g.fill.opacity = 0.18;
    g.fill.pattern = 'solido';
    g.hatch = null;
    g.halftone = false;
    g.revealed = true;
    return g;
  },

  /**
   * Gráficos finais da feição em unidades de papel, ou null se não aparece:
   * { kind, stroke: { color, widthMm, dashMm }, fill: { color, opacity, pattern },
   *   point: { sizeMm }, text: { color, sizePt, halo }, label: { show, text, sizePt, color, halo }, halftone }
   */
  resolve(feat, ctx) {
    if (!feat || isDeleted(feat)) return null;
    const hidden = this.hiddenReason(feat, ctx) !== null;
    // Revelar ocultos: o que a vista esconde aparece em magenta (só na tela)
    if (hidden && !ctx.reveal) return null;
    if (!hidden && this.hiddenByTemp(feat, ctx.temp)) return null;
    const layer = ctx.layersById.get(feat.layerId);
    const atlas = ctx.atlasHighlight;
    const matchAtlasLayer = Boolean(atlas && !hidden && String(feat.layerId) === String(atlas.layerId));
    const isAtlasActive = matchAtlasLayer && String(feat.id) === String(atlas.featureId);

    if (matchAtlasLayer && atlas.mode === 'isolate_active' && !isAtlasActive) {
      return null;
    }

    const g = this.graphicsOf(feat, layer, this.overridesFor(feat, ctx), this.labelOverride(ctx.view, feat.layerId));
    if (hidden) return this.revealGraphics(g);

    if (matchAtlasLayer) {
      if ((atlas.mode === 'dim_others' || atlas.mode === 'highlight_active') && !isAtlasActive) {
        if (!g.halftone) this.applyHalftone(g);
        g.halftone = true;
        g.opacity = Math.min(g.opacity, 0.45);
      } else if (atlas.mode === 'highlight_active' && isAtlasActive) {
        g.halftone = false;
        g.stroke.color = '#ef4444';
        g.stroke.widthMm = Math.max(0.55, g.stroke.widthMm * 1.6);
        g.stroke.dashMm = null;
        g.opacity = 1;
      }
    }
    return g;
  },

  /** Rótulo da camada: padrão de todos os rótulos + o da camada */
  labelOverride(view, layerId) {
    const d = view?.labelDefaults;
    const own = view?.labels?.[layerId];
    if (!d && !own) return null;
    return { ...(d || {}), ...(own || {}) };
  },

  /** Gráficos do projeto + ajustes (do mais fraco ao mais forte) + rótulo da camada */
  graphicsOf(feat, layer, overrides = [], labelOv = null) {
    const base = FeatureStyle.base(feat, layer);
    const g = {
      kind: base.kind,
      stroke: {
        color: base.stroke.color,
        widthMm: Math.max(0, base.stroke.width * PX_TO_MM),
        pattern: null,
        dashMm: this.parseDash(base.stroke.dash),
        // Linha composta: contorno (cor + largura extra por lado), traço bicolor e símbolos ao longo
        casing: { color: null, widthMm: 0 },
        altColor: null,
        decor: 'nenhum'
      },
      fill: {
        color: base.fill.color,
        opacity: base.fill.opacity,
        pattern: base.fill.color === 'none' ? 'nenhum' : 'solido',
        hatch: { angle: null, spacingMm: HATCH_SPACING_MM.default, widthMm: HATCH_WIDTH_MM.default }
      },
      point: { sizeMm: 2.2, icon: 'circulo' },
      opacity: 1,
      blend: 'normal',
      text: { color: base.text.color, sizePt: (base.text.size || 14) * PX_TO_PT, halo: base.text.halo },
      label: base.label.show
        ? { ...DEFAULT_LABEL, show: true, text: base.label.field }
        : { ...DEFAULT_LABEL },
      halftone: false
    };

    g.hatch = this.featureHatch(feat, base);
    for (const ov of overrides) this.applyOverride(g, ov);
    if (labelOv) Object.assign(g.label, this.cleanLabel(labelOv));

    if (g.stroke.pattern) g.stroke.dashMm = this.patternDash(g.stroke.pattern, g.stroke.widthMm);
    if (g.fill.pattern === 'nenhum') g.fill.opacity = 0;
    if (g.halftone) this.applyHalftone(g);
    return g;
  },

  /**
   * Hachura da própria feição (ferramenta Hachura do mapa): linhas por cima do preenchimento, na cor do traço.
   * Espaçamento em metros do terreno (`spacingM`); `spacingMm` vale onde não há escala (legenda).
   */
  featureHatch(feat, base) {
    const h = feat?.style?.hatch;
    if (!h || typeof h !== 'object' || (base.kind !== 'polygon' && base.kind !== 'circle')) return null;
    const meters = Number(h.espacamentoMetros) > 0 ? Number(h.espacamentoMetros) : null;
    return {
      color: h.cor || (base.stroke.color !== 'none' ? base.stroke.color : base.color),
      angle: clampNum(h.angulo, -360, 360, 45),
      spacingM: meters,
      spacingMm: meters ? HATCH_SPACING_MM.default : clampNum(h.espacamento, 3, 200, 8) * PX_TO_MM,
      widthMm: clampNum(h.espessura, 0.25, 20, 1) * PX_TO_MM,
      cross: h.cruzada === true
    };
  },

  /**
   * Gráficos de uma camada para a janela Visibilidade/Gráficos: estilo do projeto (1ª feição
   * da camada, ou a cor da camada) com o ajuste da camada na vista, sem filtros nem feições.
   */
  layerPreview(layer, features, view, { withHalftone = true } = {}) {
    const sample = (features || []).find(f => f.layerId === layer.id && !isDeleted(f))
      || { id: '__amostra', layerId: layer.id, type: 'Polygon', coordinates: [] };
    const ov = view?.layers?.[layer.id];
    const list = [view?.layerDefaults, ov].filter(Boolean).map(o => (withHalftone ? o : { ...o, halftone: false }));
    return this.graphicsOf(sample, layer, list, this.labelOverride(view, layer.id));
  },

  /** Aplica um OverrideGraphics (campos ausentes não mudam nada) */
  applyOverride(g, ov) {
    if (!ov) return;
    const s = ov.stroke || {};
    if (has(s, 'color')) g.stroke.color = s.color;
    if (has(s, 'widthMm')) g.stroke.widthMm = Math.max(0, Number(s.widthMm) || 0);
    if (has(s, 'pattern')) g.stroke.pattern = LINE_PATTERNS[s.pattern] ? s.pattern : 'continuo';
    if (has(s, 'casingColor')) g.stroke.casing.color = s.casingColor;
    if (has(s, 'casingWidthMm')) g.stroke.casing.widthMm = clampNum(s.casingWidthMm, 0, 5, 0);
    if (has(s, 'altColor')) g.stroke.altColor = s.altColor;
    if (has(s, 'decor')) g.stroke.decor = LINE_DECORS[s.decor] ? s.decor : 'nenhum';
    const f = ov.fill || {};
    // a vista escolheu o padrão do preenchimento: ele substitui a hachura da feição
    if (has(f, 'pattern')) g.hatch = null;
    if (has(f, 'color')) g.fill.color = f.color;
    if (has(f, 'opacity')) g.fill.opacity = clampNum(f.opacity, 0, 1, g.fill.opacity);
    if (has(f, 'pattern')) g.fill.pattern = FILL_PATTERNS[f.pattern] ? f.pattern : 'solido';
    if (has(f, 'hatchAngle')) g.fill.hatch.angle = clampNum(f.hatchAngle, 0, 180, null);
    if (has(f, 'hatchSpacingMm')) g.fill.hatch.spacingMm = clampNum(f.hatchSpacingMm, HATCH_SPACING_MM.min, HATCH_SPACING_MM.max, HATCH_SPACING_MM.default);
    if (has(f, 'hatchWidthMm')) g.fill.hatch.widthMm = clampNum(f.hatchWidthMm, HATCH_WIDTH_MM.min, HATCH_WIDTH_MM.max, HATCH_WIDTH_MM.default);
    const p = ov.point || {};
    if (has(p, 'icon')) g.point.icon = POINT_ICONS[p.icon] ? p.icon : 'circulo';
    if (has(p, 'sizeMm')) g.point.sizeMm = clampNum(p.sizeMm, 0.5, 20, 2.2);
    // Chamada: rótulo deslocado (mm no papel) com linha-guia até a feição
    const lb = ov.label || {};
    if (has(lb, 'dxMm')) g.label.dxMm = clampNum(lb.dxMm, -200, 200, 0);
    if (has(lb, 'dyMm')) g.label.dyMm = clampNum(lb.dyMm, -200, 200, 0);
    if (has(ov, 'opacity')) g.opacity = clampNum(ov.opacity, 0, 1, 1);
    if (has(ov, 'blend')) g.blend = BLEND_MODES[ov.blend] ? ov.blend : 'normal';
    if (has(ov, 'halftone')) g.halftone = ov.halftone === true;
    if (has(ov, 'color')) { // atalho: mesma cor no traço e no preenchimento
      g.stroke.color = ov.color;
      g.fill.color = ov.color;
    }
  },

  cleanLabel(l) {
    const out = {};
    if (has(l, 'show')) out.show = l.show === true;
    if (has(l, 'text')) out.text = String(l.text);
    if (has(l, 'sizePt')) out.sizePt = Math.min(48, Math.max(3, Number(l.sizePt) || DEFAULT_LABEL.sizePt));
    if (has(l, 'color')) out.color = l.color;
    if (has(l, 'halo')) out.halo = l.halo !== false;
    if (has(l, 'font')) out.font = PrintFonts.normalize(l.font);
    if (has(l, 'bold')) out.bold = l.bold === true;
    if (has(l, 'curved')) out.curved = l.curved === true;
    return out;
  },

  /** Texto do rótulo a partir do modelo (`{name}`, `Lote {name}\n{Área (m²)} m²`) */
  labelText(feat, template) {
    return FeatureStyle.labelText(feat, template);
  },

  /** "6, 4" (px do mapa principal) -> [mm, mm] */
  parseDash(dash) {
    if (!dash) return null;
    const parts = String(dash).split(/[\s,]+/).map(Number).filter(n => Number.isFinite(n) && n >= 0);
    if (!parts.length || parts.every(n => n === 0)) return null;
    return parts.map(n => n * DASH_PX_TO_MM);
  },

  /** Tracejado do padrão, proporcional à espessura (com mínimo legível) */
  patternDash(pattern, widthMm) {
    const p = LINE_PATTERNS[pattern];
    if (!p || !p.dashMm) return null;
    const k = Math.max(1, widthMm / 0.25);
    return p.dashMm.map(n => n * k);
  },

  applyHalftone(g) {
    const mix = (c) => this.mixWithWhite(c, 0.5);
    if (g.stroke.color !== 'none') g.stroke.color = mix(g.stroke.color);
    if (g.stroke.casing.color) g.stroke.casing.color = mix(g.stroke.casing.color);
    if (g.stroke.altColor) g.stroke.altColor = mix(g.stroke.altColor);
    if (g.fill.color !== 'none') g.fill.color = mix(g.fill.color);
    if (g.hatch) g.hatch.color = mix(g.hatch.color);
    g.label.color = mix(g.label.color);
    g.text.color = mix(g.text.color);
  },

  /** Mistura uma cor #hex/rgb() com branco (t = 0..1); cor que não reconhece volta igual */
  mixWithWhite(color, t) {
    const rgb = this.parseRgb(color);
    if (!rgb) return color;
    const m = (v) => Math.round(v + (255 - v) * t);
    return `#${[m(rgb[0]), m(rgb[1]), m(rgb[2])].map(n => n.toString(16).padStart(2, '0')).join('')}`;
  },

  parseRgb(color) {
    const v = typeof color === 'string' ? color.trim() : '';
    if (!v) return null;
    const named = {
      black: [0, 0, 0],
      white: [255, 255, 255],
      red: [255, 0, 0],
      green: [0, 128, 0],
      blue: [0, 0, 255],
      yellow: [255, 255, 0],
      orange: [255, 165, 0],
      purple: [128, 0, 128],
      gray: [128, 128, 128],
      grey: [128, 128, 128],
      cyan: [0, 255, 255],
      magenta: [255, 0, 255]
    }[v.toLowerCase()];
    if (named) return [...named];
    let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
    if (m) {
      const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    m = v.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  },

  /**
   * Entradas da legenda de um mapa: camadas que aparecem na vista (com o gráfico da vista)
   * e, depois, filtros ativos que mudam a aparência.
   */
  legendEntries(view, { features = [], layers = [], library = null, scale = 0, hiddenLayerIds = [] } = {}) {
    const ctx = this.prepare(view, { features, layers, library, scale });
    const hidden = new Set((hiddenLayerIds || []).map(String));
    const firstVisible = new Map();
    const layerStats = new Map();
    for (const f of features) {
      if (!this.isVisible(f, ctx)) continue;
      if (!firstVisible.has(f.layerId)) firstVisible.set(f.layerId, f);
      let st = layerStats.get(f.layerId);
      if (!st) { st = { count: 0, areaHa: 0 }; layerStats.set(f.layerId, st); }
      st.count += 1;
      const t = (f.type || '').toLowerCase();
      if (t === 'polygon' || t === 'multipolygon') {
        const norm = FeatureGeometryUtils.normalizeCoordinates(f);
        if (norm?.length) st.areaHa += FeatureGeometryUtils.calculatePolygonArea(norm) / 10000;
      }
    }
    const entries = [];
    layers.forEach(l => {
      if (hidden.has(String(l.id))) return;
      const sample = firstVisible.get(l.id);
      if (!sample) return;
      // Amostra: estilo do projeto + camada na vista (sem filtros nem ajustes por feição)
      const g = this.resolve(sample, { ...ctx, filters: [], view: { ...ctx.view, elements: {} } });
      const st = layerStats.get(l.id) || { count: 0, areaHa: 0 };
      if (g) entries.push({ id: l.id, name: l.name || 'Camada', kind: g.kind, graphics: g, count: st.count, areaHa: st.areaHa });
    });
    ctx.filters.forEach(({ entry, def, ids }) => {
      if (entry.visible === false || !ids.size || hidden.has(`filter:${def.id}`)) return;
      if (!entry.stroke && !entry.fill && !entry.color && !entry.halftone && !entry.point && entry.opacity === undefined && !entry.blend) return;
      const matching = features.filter(f => ids.has(String(f.id)) && this.isVisible(f, ctx));
      const sample = matching[0];
      if (!sample) return;
      let areaHa = 0;
      matching.forEach(f => {
        const t = (f.type || '').toLowerCase();
        if (t === 'polygon' || t === 'multipolygon') {
          const norm = FeatureGeometryUtils.normalizeCoordinates(f);
          if (norm?.length) areaHa += FeatureGeometryUtils.calculatePolygonArea(norm) / 10000;
        }
      });
      const g = this.resolve(sample, ctx);
      if (g) entries.push({ id: `filter:${def.id}`, name: def.name || 'Filtro', kind: g.kind, graphics: g, isFilter: true, count: matching.length, areaHa });
    });
    return entries;
  }
};
