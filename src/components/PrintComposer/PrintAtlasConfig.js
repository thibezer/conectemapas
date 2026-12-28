/* ==========================================================================
   ConecteMapas - PrintAtlasConfig
   Responsabilidade Única: modelo, valores padrão, normalização e serialização
   da configuração do Gerador de Atlas por prancha (módulo puro, sem DOM).
   ========================================================================== */

export const STANDARD_SCALES = [
  50, 100, 200, 250, 500, 750,
  1000, 1250, 1500, 2000, 2500, 5000, 7500,
  10000, 15000, 20000, 25000, 50000, 75000,
  100000, 250000, 500000, 1000000
];

export const ATLAS_SCALE_MODES = ['auto', 'rounded', 'fixed'];
export const ATLAS_HIGHLIGHT_MODES = ['none', 'dim_others', 'highlight_active', 'isolate_active'];
export const ATLAS_SORT_DIRS = ['asc', 'desc'];

export const DEFAULT_ATLAS_CONFIG = Object.freeze({
  layerId: '',
  mapItemId: '',
  scaleMode: 'auto',
  marginPct: 15,
  fixedScale: 1000,
  sortField: 'name',
  sortDir: 'asc',
  filterText: '',
  includeHidden: false,
  highlightMode: 'none',
  pagePattern: ''
});

function parseFiniteNumber(raw, fallback, min, max) {
  if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export class PrintAtlasConfig {
  /**
   * Normaliza uma configuração arbitrária (ex.: vinda do armazenamento ou da UI),
   * preservando marginPct === 0 e saneando enums e limites numéricos.
   */
  static normalize(raw = {}) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const scaleMode = ATLAS_SCALE_MODES.includes(src.scaleMode)
      ? src.scaleMode
      : DEFAULT_ATLAS_CONFIG.scaleMode;
    const highlightMode = ATLAS_HIGHLIGHT_MODES.includes(src.highlightMode)
      ? src.highlightMode
      : DEFAULT_ATLAS_CONFIG.highlightMode;
    const sortDir = ATLAS_SORT_DIRS.includes(src.sortDir)
      ? src.sortDir
      : DEFAULT_ATLAS_CONFIG.sortDir;
    const sortField = typeof src.sortField === 'string' && src.sortField.trim()
      ? src.sortField.trim()
      : DEFAULT_ATLAS_CONFIG.sortField;

    return {
      layerId: typeof src.layerId === 'string' ? src.layerId : DEFAULT_ATLAS_CONFIG.layerId,
      mapItemId: typeof src.mapItemId === 'string' ? src.mapItemId : DEFAULT_ATLAS_CONFIG.mapItemId,
      scaleMode,
      marginPct: parseFiniteNumber(src.marginPct, DEFAULT_ATLAS_CONFIG.marginPct, 0, 100),
      fixedScale: Math.round(parseFiniteNumber(src.fixedScale, DEFAULT_ATLAS_CONFIG.fixedScale, 50, 10000000)),
      sortField,
      sortDir,
      filterText: typeof src.filterText === 'string' ? src.filterText : DEFAULT_ATLAS_CONFIG.filterText,
      includeHidden: Boolean(src.includeHidden),
      highlightMode,
      pagePattern: typeof src.pagePattern === 'string' ? src.pagePattern.slice(0, 120) : DEFAULT_ATLAS_CONFIG.pagePattern
    };
  }

  /**
   * Retorna cópia plana normalizada pronta para persistir em `sheet.atlasConfig`.
   */
  static serialize(cfg) {
    return this.normalize(cfg);
  }
}
