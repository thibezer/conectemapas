/* ==========================================================================
   ConecteMapas - FeatureStyle
   Responsabilidade Única: estilo de uma feição no projeto (feature.style, feature.color,
   layer.color), lido do mesmo jeito pelo mapa principal (CanvasMapEngine) e pelas
   pranchas (PrintViewResolver). Puro: sem DOM nem Leaflet.
   ========================================================================== */

export const DEFAULT_FEATURE_COLOR = '#00E08A';

/** Espessura do mapa principal (px de tela) -> espessura no papel (mm). 2,5 px = pena 0,25 mm. */
export const PX_TO_MM = 0.1;

const NONE = new Set(['none', 'transparent']);

/** Número finito dentro de [min, max]; valor inválido (texto, NaN, vazio) vira `fallback`. */
function num(v, fallback, min = -Infinity, max = Infinity) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export const DASH_SCALE_MIN = 0.1;
export const DASH_SCALE_MAX = 20;

/** Escala do tracejado (`style.strokeDashScale`): inválida ou <= 0 = 1; limitada a [0,1; 20]. */
export function dashScaleOf(s) {
  const n = Number(s?.strokeDashScale);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(DASH_SCALE_MAX, Math.max(DASH_SCALE_MIN, n));
}

/** Aplica a escala ao padrão ('6, 4' -> '12, 8' com 2x). Sem padrão, devolve `undefined`. */
export function scaleDash(dash, scale = 1) {
  if (!dash) return undefined;
  if (scale === 1) return String(dash);
  const parts = String(dash).split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (!parts.length) return undefined;
  return parts.map((n) => Math.round(n * scale * 100) / 100).join(', ');
}

export const FeatureStyle = {
  /** 'polygon' | 'line' | 'point' | 'text' | 'circle' */
  kind(feat) {
    const t = String(feat?.type || '').toLowerCase();
    if (t === 'polygon' || t === 'multipolygon') return 'polygon';
    if (t === 'linestring' || t === 'line' || t === 'multilinestring') return 'line';
    if (t === 'text') return 'text';
    if (t === 'circle') return 'circle';
    return 'point';
  },

  /**
   * Estilo do projeto, normalizado:
   * { kind, color, stroke: { color, width (px), dash }, fill: { color, opacity },
   *   marker: { icon, size, rotation }, label: { show, field }, text: { color, size, halo } }
   * `color: 'none'` em traço ou preenchimento = não desenhar.
   */
  base(feat, layer) {
    const s = feat?.style || {};
    const kind = this.kind(feat);
    const color = feat?.color || layer?.color || DEFAULT_FEATURE_COLOR;
    const fillNone = NONE.has(s.fillColor);
    const strokeNone = NONE.has(s.strokeColor);

    let strokeColor;
    if (kind === 'text') strokeColor = s.textColor || '#ffffff';
    else if (strokeNone) strokeColor = 'none';
    else if (s.strokeColor) strokeColor = s.strokeColor;
    else if (kind === 'line') strokeColor = color;
    else strokeColor = s.fillColor && !fillNone ? '#ffffff' : color;

    const strokeWidth = strokeNone
      ? 0
      : num(s.strokeWidth, num(layer?.strokeWidth, 2.5, 0, 50), 0, 50);
    const rawDash = (s.strokeDashArray !== undefined && s.strokeDashArray !== null)
      ? s.strokeDashArray
      : (layer?.dashArray || '');

    return {
      kind,
      color,
      stroke: {
        color: strokeColor,
        width: strokeWidth,
        dash: scaleDash(rawDash, dashScaleOf(s))
      },
      fill: {
        color: fillNone ? 'none' : (s.fillColor || color),
        opacity: fillNone ? 0 : num(s.fillOpacity, 0.35, 0, 1)
      },
      marker: {
        icon: s.markerIcon,
        size: num(s.markerSize, 24, 1, 400),
        rotation: num(s.markerRotation, 0)
      },
      label: { show: s.showLabel === true, field: s.labelField || 'name' },
      text: {
        color: s.textColor || '#ffffff',
        size: num(s.fontSize, undefined, 1, 400),
        halo: Boolean(s.halo)
      }
    };
  },

  /** Valor do campo de rótulo (aceita campos da feição e de `properties`) */
  fieldValue(feat, field) {
    if (!feat || !field) return '';
    const direct = { name: feat.name, category: feat.category, description: feat.description, type: feat.type };
    const v = field in direct ? direct[field] : feat.properties?.[field];
    return v === null || v === undefined ? '' : String(v);
  },

  /**
   * Texto do rótulo a partir de um modelo: `Lote {name}\n{Área (m²)} m²`.
   * Sem chaves, o modelo é tratado como nome de campo (compatível com `labelField`).
   */
  labelText(feat, template) {
    if (!template) return '';
    if (!template.includes('{')) return this.fieldValue(feat, template);
    return template
      .replace(/\{([^{}]+)\}/g, (_, f) => this.fieldValue(feat, f.trim()))
      .replace(/\\n/g, '\n')
      .trim();
  }
};
