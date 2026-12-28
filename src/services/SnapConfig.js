/* ==========================================================================
   ConecteMapas - SnapConfig (SRP Module)
   Fonte única de verdade (pura, sem DOM/Leaflet) para os modos OSNAP,
   valores padrão, metadados de UI e sanitização/contagem.
   ========================================================================== */

export const SNAP_TYPES = Object.freeze([
  'vertice',
  'intersecao',
  'centro',
  'centroGeometrico',
  'quadrante',
  'perpendicular',
  'tangente',
  'meio',
  'aresta'
]);

export const DEFAULT_SNAP_TYPES = Object.freeze({
  vertice: true,
  intersecao: true,
  centro: true,
  centroGeometrico: false,
  quadrante: true,
  perpendicular: true,
  tangente: true,
  meio: true,
  aresta: true
});

export const SNAP_TYPE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'vertice', label: 'Vértice', hint: 'Extremidades e nós' }),
  Object.freeze({ id: 'meio', label: 'Meio', hint: 'Ponto médio de segmentos' }),
  Object.freeze({ id: 'centro', label: 'Centro', hint: 'Centro de círculos e elipses' }),
  Object.freeze({ id: 'centroGeometrico', label: 'Centro Geométrico', hint: 'Centróide de polígonos' }),
  Object.freeze({ id: 'quadrante', label: 'Quadrante', hint: '0°, 90°, 180° e 270°' }),
  Object.freeze({ id: 'intersecao', label: 'Interseção', hint: 'Cruzamento entre arestas' }),
  Object.freeze({ id: 'perpendicular', label: 'Perpendicular', hint: 'Ângulo reto (90°) ao segmento' }),
  Object.freeze({ id: 'tangente', label: 'Tangente', hint: 'Tangência a círculos/arcos' }),
  Object.freeze({ id: 'aresta', label: 'Aresta', hint: 'Ponto mais próximo da borda' })
]);

export const SNAP_STORAGE_KEY = 'cm_snap_types';

/**
 * Normaliza um objeto parcial de modos OSNAP preservando apenas chaves válidas.
 * @param {Object} [raw={}]
 * @returns {Record<string, boolean>}
 */
export function sanitizeSnapTypes(raw = {}) {
  const out = { ...DEFAULT_SNAP_TYPES };
  if (raw && typeof raw === 'object') {
    for (const key of SNAP_TYPES) {
      if (key in raw) out[key] = Boolean(raw[key]);
    }
  }
  return out;
}

/**
 * Conta quantos modos OSNAP estão ativos.
 * @param {Object} [types={}]
 * @returns {number}
 */
export function countActiveSnapTypes(types = {}) {
  return Object.values(sanitizeSnapTypes(types)).filter(Boolean).length;
}
