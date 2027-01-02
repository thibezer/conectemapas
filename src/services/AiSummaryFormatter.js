/* ==========================================================================
   ConecteMapas - AiSummaryFormatter
   Gera um resumo enxuto em texto simples do projeto atual em memória para ser
   colado diretamente em uma IA, sem expor campos internos (prefixados com "_").
   ========================================================================== */

const GEOM_LABELS = {
  polygon: 'Polígono',
  multipolygon: 'Multipolígono',
  polyline: 'Linha',
  line: 'Linha',
  point: 'Ponto',
  marker: 'Ponto',
  circle: 'Círculo',
  rectangle: 'Retângulo'
};

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Extrai pares [lat, lng] válidos de coordenadas em qualquer profundidade.
 */
function collectPoints(coords, out = []) {
  if (!Array.isArray(coords) || coords.length === 0) return out;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    if (isFiniteNumber(coords[0]) && isFiniteNumber(coords[1])) {
      out.push([coords[0], coords[1]]);
    }
    return out;
  }
  if (coords[0] && typeof coords[0] === 'object' && !Array.isArray(coords[0])) {
    for (const p of coords) {
      if (p && isFiniteNumber(p.lat) && isFiniteNumber(p.lng)) {
        out.push([p.lat, p.lng]);
      }
    }
    return out;
  }
  for (const item of coords) collectPoints(item, out);
  return out;
}

/**
 * Calcula caixa envolvente, centroide médio e quantidade de vértices.
 */
export function summarizeGeometry(coordinates) {
  const pts = collectPoints(coordinates);
  if (pts.length === 0) return { vertexCount: 0, centroid: null, bbox: null };

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let sumLat = 0;
  let sumLng = 0;

  for (const [lat, lng] of pts) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    sumLat += lat;
    sumLng += lng;
  }

  const r = (n) => Math.round(n * 1e6) / 1e6;
  return {
    vertexCount: pts.length,
    centroid: [r(sumLat / pts.length), r(sumLng / pts.length)],
    bbox: [r(minLat), r(minLng), r(maxLat), r(maxLng)]
  };
}

/**
 * Remove propriedades internas (chaves iniciadas por "_") e valores vazios.
 */
export function sanitizePublicProperties(props) {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('_')) continue;
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'object') continue;
    clean[k] = v;
  }
  return clean;
}

/**
 * Formata um projeto em memória como texto simples enxuto para leitura por IA.
 * @param {Object} params
 * @param {Object} params.project - { id, name, description, center, zoom, basemap }
 * @param {Array}  params.layers
 * @param {Array}  params.features
 * @param {number} [params.maxFeatures=100]
 */
export function formatProjectSummaryForAi({ project = {}, layers = [], features = [], maxFeatures = 100 } = {}) {
  const safeLayers = Array.isArray(layers) ? layers : [];
  const safeFeatures = Array.isArray(features) ? features.filter(f => f && !f.is_deleted && !f._deleted && !f.deleted_at) : [];

  const layerById = new Map();
  const countByLayer = new Map();
  const geomCountByLayer = new Map();

  for (const l of safeLayers) {
    if (!l || !l.id) continue;
    layerById.set(l.id, l);
    countByLayer.set(l.id, 0);
    geomCountByLayer.set(l.id, {});
  }

  for (const f of safeFeatures) {
    const lid = f.layerId || '';
    countByLayer.set(lid, (countByLayer.get(lid) || 0) + 1);
    const gm = geomCountByLayer.get(lid) || {};
    const t = String(f.type || 'outro').toLowerCase();
    gm[t] = (gm[t] || 0) + 1;
    geomCountByLayer.set(lid, gm);
  }

  const lines = [];
  lines.push(`PROJETO: ${project.name || 'Sem título'}`);
  if (project.id) lines.push(`ID: ${project.id}`);
  if (project.description) lines.push(`Descrição: ${project.description}`);
  if (Array.isArray(project.center) && project.center.length === 2 && isFiniteNumber(project.center[0]) && isFiniteNumber(project.center[1])) {
    lines.push(`Centro do mapa: ${project.center[0].toFixed(6)}, ${project.center[1].toFixed(6)} (zoom ${project.zoom ?? '-'})`);
  }
  lines.push(`Resumo: ${safeLayers.length} camada(s), ${safeFeatures.length} feição(ões)`);
  lines.push('');

  lines.push('CAMADAS:');
  if (safeLayers.length === 0) {
    lines.push('- Nenhuma camada cadastrada.');
  } else {
    for (const l of safeLayers) {
      if (l.isGroup) continue;
      const total = countByLayer.get(l.id) || 0;
      const gm = geomCountByLayer.get(l.id) || {};
      const typesText = Object.entries(gm)
        .map(([k, v]) => `${v} ${GEOM_LABELS[k] || k}`)
        .join(', ');
      const vis = l.visible === false ? 'oculta' : 'visível';
      lines.push(`- ${l.name || l.id} (${vis}): ${total} feição(ões)${typesText ? ` [${typesText}]` : ''}`);
    }
  }
  lines.push('');

  const limit = Math.max(1, Math.min(500, Number(maxFeatures) || 100));
  const slice = safeFeatures.slice(0, limit);
  lines.push(`FEIÇÕES (${slice.length} de ${safeFeatures.length}):`);
  if (slice.length === 0) {
    lines.push('- Nenhuma feição cadastrada.');
  } else {
    for (const f of slice) {
      const layerName = layerById.get(f.layerId)?.name || f.layerId || 'Sem camada';
      const typeLabel = GEOM_LABELS[String(f.type || '').toLowerCase()] || f.type || 'Feição';
      const geom = summarizeGeometry(f.coordinates);
      const props = sanitizePublicProperties(f.properties);
      const propsParts = Object.entries(props)
        .slice(0, 8)
        .map(([k, v]) => `${k}: ${v}`);

      let row = `- [${typeLabel}] ${f.name || f.id} | Camada: ${layerName}`;
      if (f.visible === false) row += ' (oculta)';
      if (geom.centroid) {
        row += ` | Centro: ${geom.centroid[0]}, ${geom.centroid[1]}`;
      }
      if (propsParts.length > 0) {
        row += ` | ${propsParts.join('; ')}`;
      }
      lines.push(row);
    }
  }

  if (safeFeatures.length > slice.length) {
    lines.push(`... e mais ${safeFeatures.length - slice.length} feição(ões) não listadas neste resumo.`);
  }

  return lines.join('\n');
}
