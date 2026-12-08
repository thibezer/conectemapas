/* ==========================================================================
   ConecteMapas - UrbanGenerator (Experimental)
   Motor puro (sem DOM) para criação paramétrica de:
   - Camadas padrão (Quadras, Lotes, Sistema Viário, Sinalização)
   - Subdivisão de quadras/glebas em lotes (por testada, quantidade ou área)
   - Ruas por eixo viário (pista + calçadas + sinalização de eixo/bordo)
   - Sinalização vertical (placas com ícone/cor/rotação) e horizontal (faixa de pedestres, linhas)
   - Vegetação (árvores, palmeiras, arbustos, flores, grama e cerca-viva)
   Usa Geodesy (GRS80) para projeção métrica local e FeatureGeometryUtils para métricas.
   ========================================================================== */

import { Geodesy } from './Geodesy.js';
import { FeatureGeometryUtils } from './MapEngine/FeatureGeometryUtils.js';

export const URBAN_LAYER_IDS = {
  blocks: 'layer-exp-quadras',
  lots: 'layer-exp-lotes',
  streets: 'layer-exp-ruas',
  signage: 'layer-exp-sinalizacao',
  vegetation: 'layer-exp-vegetacao'
};

export const URBAN_LAYER_DEFS = [
  { id: URBAN_LAYER_IDS.blocks, name: 'Quadras', color: '#6366f1', visible: true, opacity: 0.45, locked: false },
  { id: URBAN_LAYER_IDS.lots, name: 'Lotes', color: '#00E08A', visible: true, opacity: 0.38, locked: false },
  { id: URBAN_LAYER_IDS.streets, name: 'Sistema Viário', color: '#64748b', visible: true, opacity: 0.65, locked: false },
  { id: URBAN_LAYER_IDS.signage, name: 'Sinalização', color: '#f59e0b', visible: true, opacity: 1, locked: false },
  { id: URBAN_LAYER_IDS.vegetation, name: 'Vegetação', color: '#16a34a', visible: true, opacity: 1, locked: false }
];

export const TRAFFIC_SIGN_CATALOG = {
  pare: { label: 'PARE (R-1)', icon: 'warning', color: '#ef4444', size: 26 },
  preferencia: { label: 'Dê a Preferência (R-2)', icon: 'warning', color: '#f59e0b', size: 24 },
  velocidade: { label: 'Velocidade Máx. (R-19)', icon: 'boundary', color: '#ef4444', size: 24 },
  sentido_unico: { label: 'Sentido Único (R-24a)', icon: 'boundary', color: '#3b82f6', size: 24 },
  proibido_estacionar: { label: 'Proibido Estacionar (R-6a)', icon: 'warning', color: '#dc2626', size: 24 },
  semaforo: { label: 'Semáforo', icon: 'tower', color: '#eab308', size: 26 },
  pedestre: { label: 'Travessia Pedestres (A-32b)', icon: 'warning', color: '#f59e0b', size: 24 }
};

/**
 * Vegetação em PLANTA (vista de cima, como em projeto de paisagismo): a copa é um polígono em
 * tamanho real (diâmetro em metros) e o centro (tronco) é o ponto mestre.
 * forma: contorno da copa; detalhe: traços internos (galhos/nervuras).
 */
export const VEGETATION_CATALOG = {
  arvore_copa: { label: 'Árvore (copa em nuvem)', color: '#16a34a', diameter: 6, forma: 'nuvem', detalhe: 'galhos' },
  arvore_ornamental: { label: 'Árvore ornamental', color: '#22c55e', diameter: 4, forma: 'circulo', detalhe: 'raios' },
  conifera: { label: 'Conífera / Pinheiro', color: '#15803d', diameter: 4, forma: 'estrela', detalhe: null },
  palmeira: { label: 'Palmeira', color: '#65a30d', diameter: 5, forma: 'palma', detalhe: null },
  arbusto: { label: 'Arbusto', color: '#4ade80', diameter: 1.5, forma: 'moita', detalhe: null },
  flor: { label: 'Flor / Canteiro', color: '#ec4899', diameter: 0.6, forma: 'roseta', detalhe: null },
  grama: { label: 'Grama / Forração', color: '#84cc16', diameter: 2.5, forma: 'mancha', detalhe: null }
};

export const VEGETATION_DIAMETER_RANGE = { min: 0.3, max: 40 };

/**
 * Alça de escala (kit: `estilo.alcaEscala`) da planta: só o ponto mestre a tem, com o raio da copa.
 * @returns {{centro:[number,number], raioM:number, minM:number, maxM:number}|null}
 */
export function vegetationScaleHandle(feat) {
  const g = readGroup(feat);
  if (!g || g.tipo !== 'vegetacao' || g.papel !== 'mestre' || !Array.isArray(feat.coordinates)) return null;
  const d = Number(g.params?.diameter);
  if (!Number.isFinite(d) || d <= 0) return null;
  return {
    centro: [feat.coordinates[0], feat.coordinates[1]],
    raioM: d / 2,
    minM: VEGETATION_DIAMETER_RANGE.min / 2,
    maxM: VEGETATION_DIAMETER_RANGE.max / 2
  };
}

/** Contorno da copa (em metros, centrado na origem) de raio r. */
function vegetationOutline(forma, r) {
  const pts = [];
  const push = (rad, th) => pts.push([rad * Math.cos(th), rad * Math.sin(th)]);
  const N = { nuvem: 56, circulo: 36, estrela: 28, palma: 36, moita: 40, roseta: 60, mancha: 40 }[forma] || 36;
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    switch (forma) {
      case 'nuvem': push(r * (0.9 + 0.1 * Math.abs(Math.cos(th * 5))) , th); break; // 10 lóbulos
      case 'estrela': push(i % 2 === 0 ? r : r * 0.55, th); break; // 14 pontas
      case 'palma': push(i % 2 === 0 ? r : r * 0.16, th); break; // 18 folhas
      case 'moita': push(r * (0.85 + 0.1 * Math.sin(th * 3 + 0.6) + 0.05 * Math.cos(th * 5)), th); break;
      case 'roseta': push(r * (0.5 + 0.5 * Math.abs(Math.cos(th * 2.5))), th); break; // 5 pétalas
      case 'mancha': push(r * (0.92 + 0.08 * Math.sin(th * 4)), th); break;
      default: push(r, th);
    }
  }
  return pts;
}

/** Traços internos da copa (em metros). */
function vegetationDetails(detalhe, r) {
  const out = [];
  if (detalhe === 'galhos' || detalhe === 'raios') {
    const n = detalhe === 'galhos' ? 6 : 8;
    const rot = detalhe === 'galhos' ? 0.35 : 0;
    for (let i = 0; i < n; i++) {
      const th = rot + (i / n) * Math.PI * 2;
      out.push([[0, 0], [r * (detalhe === 'galhos' ? 0.7 : 0.85) * Math.cos(th), r * (detalhe === 'galhos' ? 0.7 : 0.85) * Math.sin(th)]]);
    }
  }
  return out;
}

const MAX_LOT_COLUMNS = 500;

export function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${Math.random().toString(36).slice(2, 5)}`;
}

/* --------------------------------------------------------------------------
   Modelo paramétrico (estilo Revit): cada elemento urbano é um GRUPO com uma
   feição MESTRE (geometria que o usuário controla: eixo, linha da faixa, polígono
   da quadra ou a própria placa) e MEMBROS derivados (pista, calçada, barras, lotes).
   Os parâmetros ficam no mestre (JSON em properties.grupo_params) e os membros
   são regerados quando eles ou a geometria do mestre mudam.
   -------------------------------------------------------------------------- */
export const GRUPO_PROPS = { id: 'grupo_id', tipo: 'grupo_tipo', papel: 'grupo_papel', params: 'grupo_params' };

/** Marca uma feição como parte de um grupo paramétrico. `params` só vai no mestre. */
export function tagGroup(feat, { groupId, tipo, papel, params = null }) {
  feat.properties = {
    ...(feat.properties || {}),
    [GRUPO_PROPS.id]: groupId,
    [GRUPO_PROPS.tipo]: tipo,
    [GRUPO_PROPS.papel]: papel
  };
  if (params) feat.properties[GRUPO_PROPS.params] = JSON.stringify(params);
  return feat;
}

/** Lê a marca de grupo de uma feição (ou null). */
export function readGroup(feat) {
  const pr = feat?.properties;
  if (!pr || !pr[GRUPO_PROPS.id] || !pr[GRUPO_PROPS.tipo]) return null;
  let params = null;
  if (pr[GRUPO_PROPS.params]) {
    try { params = JSON.parse(pr[GRUPO_PROPS.params]); } catch { params = null; }
  }
  return { groupId: pr[GRUPO_PROPS.id], tipo: pr[GRUPO_PROPS.tipo], papel: pr[GRUPO_PROPS.papel] || 'membro', params };
}

/** Calcula centroide simples de um anel [lat, lng][]. */
function ringRefPoint(ring) {
  let lat = 0;
  let lng = 0;
  for (const p of ring) {
    lat += p[0];
    lng += p[1];
  }
  const n = ring.length || 1;
  return [lat / n, lng / n];
}

/** Cria conversor local plano tangente GRS80 em metros a partir de [refLat, refLng]. */
function createLocalFrame(refPoint) {
  const [refLat, refLng] = refPoint;
  const perDeg = Geodesy.metersPerDegree(refLat);
  const lngScale = Math.max(perDeg.lng, 1);
  return {
    toXY: ([lat, lng]) => [(lng - refLng) * lngScale, (lat - refLat) * perDeg.lat],
    toLatLng: ([x, y]) => [refLat + y / perDeg.lat, refLng + x / lngScale]
  };
}

function rotatePoint([x, y], cosA, sinA) {
  return [x * cosA - y * sinA, x * sinA + y * cosA];
}

function polygonArea2D(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/**
 * Recorta um polígono 2D por um semiplano (Sutherland-Hodgman).
 * inside(p) retorna true se p está dentro do semiplano; intersect(a, b) retorna a interseção.
 */
function clipPolygonHalfPlane(poly, inside, intersect) {
  if (!poly || poly.length < 3) return [];
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const currIn = inside(curr);
    const prevIn = inside(prev);
    if (currIn) {
      if (!prevIn) out.push(intersect(prev, curr));
      out.push(curr);
    } else if (prevIn) {
      out.push(intersect(prev, curr));
    }
  }
  return out;
}

/** Recorta um polígono 2D pelo retângulo alinhado aos eixos [minX, maxX] × [minY, maxY]. */
function clipPolygonRect(poly, minX, maxX, minY, maxY) {
  let res = clipPolygonHalfPlane(
    poly,
    ([x]) => x >= minX,
    ([x1, y1], [x2, y2]) => {
      const t = (minX - x1) / (x2 - x1 || 1e-12);
      return [minX, y1 + t * (y2 - y1)];
    }
  );
  res = clipPolygonHalfPlane(
    res,
    ([x]) => x <= maxX,
    ([x1, y1], [x2, y2]) => {
      const t = (maxX - x1) / (x2 - x1 || 1e-12);
      return [maxX, y1 + t * (y2 - y1)];
    }
  );
  res = clipPolygonHalfPlane(
    res,
    ([, y]) => y >= minY,
    ([x1, y1], [x2, y2]) => {
      const t = (minY - y1) / (y2 - y1 || 1e-12);
      return [x1 + t * (x2 - x1), minY];
    }
  );
  res = clipPolygonHalfPlane(
    res,
    ([, y]) => y <= maxY,
    ([x1, y1], [x2, y2]) => {
      const t = (maxY - y1) / (y2 - y1 || 1e-12);
      return [x1 + t * (x2 - x1), maxY];
    }
  );
  return res;
}

/** Remove vértice de fechamento duplicado e vértices consecutivos idênticos. */
function cleanRing(ring) {
  if (!Array.isArray(ring)) return [];
  const pts = ring.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-10 && Math.abs(first[1] - last[1]) < 1e-10) {
      pts.pop();
    }
  }
  return pts;
}

/** Determina o ângulo dominante (radianos) pela maior aresta do polígono 2D. */
function dominantEdgeAngle(pts) {
  let maxLenSq = -1;
  let angle = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq > maxLenSq) {
      maxLenSq = lenSq;
      angle = Math.atan2(dy, dx);
    }
  }
  return angle;
}

/** Interseção de duas retas 2D dadas por (p1 + t*d1) e (p2 + u*d2). */
function lineIntersection2D(p1, d1, p2, d2) {
  const det = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(det) < 1e-8) return null;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const t = (dx * d2[1] - dy * d2[0]) / det;
  return [p1[0] + t * d1[0], p1[1] + t * d1[1]];
}

export class UrbanGenerator {
  /**
   * Próximo código sequencial: "Q-01" → "Q-02", "Rua A" → "Rua B", "Av. Central" → "Av. Central 2".
   * @param {string} value
   * @param {number} [steps=1]
   */
  static incrementCode(value, steps = 1) {
    let s = String(value ?? '').trim();
    if (!s) return s;
    for (let i = 0; i < steps; i++) {
      const num = s.match(/^(.*?)(\d+)$/);
      if (num) {
        s = num[1] + String(Number(num[2]) + 1).padStart(num[2].length, '0');
        continue;
      }
      const letter = s.match(/^(.*?(?:^|[^A-Za-zÀ-ÿ]))([A-Y])$/);
      if (letter) {
        s = letter[1] + String.fromCharCode(letter[2].charCodeAt(0) + 1);
        continue;
      }
      s = `${s} 2`;
    }
    return s;
  }

  /**
   * Garante que as 4 camadas padrão existam no projeto sem duplicar IDs ou nomes.
   * @param {Array} layers Lista atual de camadas do app
   * @returns {{ layers: Array, added: Array }}
   */
  static ensureUrbanLayers(layers = []) {
    const existing = Array.isArray(layers) ? [...layers] : [];
    const added = [];
    for (const def of URBAN_LAYER_DEFS) {
      const found = existing.find(l => l.id === def.id || String(l.name || '').toLowerCase() === def.name.toLowerCase());
      if (!found) {
        const copy = { ...def };
        existing.push(copy);
        added.push(copy);
      }
    }
    return { layers: existing, added };
  }

  /** Retorna o ID efetivo da camada urbana (respeita camada já existente com mesmo nome). */
  static resolveLayerId(layers = [], key = 'lots') {
    const def = URBAN_LAYER_DEFS.find(d => d.id === URBAN_LAYER_IDS[key]);
    if (!def) return URBAN_LAYER_IDS.lots;
    const found = (layers || []).find(l => l.id === def.id || String(l.name || '').toLowerCase() === def.name.toLowerCase());
    return found ? found.id : def.id;
  }

  /**
   * Subdivide um polígono de quadra/gleba em lotes paramétricos.
   * @param {Object} blockFeature Feição Polygon de origem
   * @param {Object} opts
   * @param {'frontage'|'count'|'area'} [opts.mode='frontage']
   * @param {number} [opts.frontageMeters=12]
   * @param {number} [opts.lotCount=6]
   * @param {number} [opts.targetAreaM2=300]
   * @param {boolean} [opts.doubleFront=true] Divide em duas fileiras (frente + fundo)
   * @param {'auto'|number} [opts.orientation='auto'] Ângulo em graus ou 'auto'
   * @param {string} [opts.blockCode='Q-01']
   * @param {string} [opts.prefix='Lote']
   * @param {number} [opts.startNumber=1]
   * @param {string} [opts.layerId]
   * @returns {Array<Object>} Lista de feições Polygon prontas para salvar
   */
  static subdivideBlockToLots(blockFeature, opts = {}) {
    if (!blockFeature || blockFeature.type !== 'Polygon') return [];
    const depth = FeatureGeometryUtils.coordinateDepth(blockFeature.coordinates);
    const outerRingRaw = depth === 2 ? blockFeature.coordinates
      : depth === 3 ? blockFeature.coordinates[0]
      : depth === 4 ? blockFeature.coordinates[0]?.[0]
      : null;

    const outerRing = cleanRing(outerRingRaw);
    if (outerRing.length < 3) return [];

    const mode = opts.mode || 'frontage';
    const frontageMeters = Math.max(2, Number(opts.frontageMeters) || 12);
    const lotCount = Math.max(1, Math.round(Number(opts.lotCount) || 6));
    const targetAreaM2 = Math.max(20, Number(opts.targetAreaM2) || 300);
    const doubleFront = opts.doubleFront !== false;
    const blockCode = String(opts.blockCode || 'Q-01').trim() || 'Q-01';
    const prefix = String(opts.prefix || 'Lote').trim() || 'Lote';
    const startNumber = Math.max(1, Math.round(Number(opts.startNumber) || 1));
    const layerId = opts.layerId || URBAN_LAYER_IDS.lots;
    const groupId = opts.groupId || blockFeature.properties?.[GRUPO_PROPS.id] || makeId('grp_quadra');

    const ref = ringRefPoint(outerRing);
    const frame = createLocalFrame(ref);
    const pts2D = outerRing.map(frame.toXY);

    const angle = (opts.orientation !== undefined && opts.orientation !== 'auto' && Number.isFinite(Number(opts.orientation)))
      ? (Number(opts.orientation) * Math.PI) / 180
      : dominantEdgeAngle(pts2D);

    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);
    const cosInv = Math.cos(angle);
    const sinInv = Math.sin(angle);

    const rotated = pts2D.map(p => rotatePoint(p, cosA, sinA));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of rotated) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const totalWidth = maxX - minX;
    const totalDepth = maxY - minY;
    const totalArea2D = polygonArea2D(rotated);
    if (totalWidth < 1 || totalDepth < 1 || totalArea2D < 1) return [];

    // Só divide em 2 fileiras (frente + fundo) se a profundidade comportar (>= 12 m)
    const rows = (doubleFront && totalDepth >= 12) ? 2 : 1;

    let cols;
    if (mode === 'count') {
      cols = Math.max(1, Math.ceil(lotCount / rows));
    } else if (mode === 'area') {
      const estTotal = Math.max(1, Math.round(totalArea2D / targetAreaM2));
      cols = Math.max(1, Math.ceil(estTotal / rows));
    } else {
      cols = Math.max(1, Math.floor(totalWidth / frontageMeters));
    }

    // Proteção contra parâmetros extremos (ex.: testada de 2 m em gleba de km)
    cols = Math.min(cols, MAX_LOT_COLUMNS);
    const sliceWidth = totalWidth / cols;
    const yRanges = rows === 2
      ? [[minY, minY + totalDepth / 2], [minY + totalDepth / 2, maxY]]
      : [[minY, maxY]];

    const lots = [];
    let num = startNumber;
    const now = new Date().toISOString();

    for (let r = 0; r < yRanges.length; r++) {
      const [y0, y1] = yRanges[r];
      for (let c = 0; c < cols; c++) {
        if (mode === 'count' && lots.length >= lotCount) break;
        const x0 = minX + c * sliceWidth;
        const x1 = (c === cols - 1) ? maxX : (minX + (c + 1) * sliceWidth);
        const clipped = clipPolygonRect(rotated, x0, x1, y0, y1);
        if (clipped.length < 3) continue;
        if (polygonArea2D(clipped) < 4) continue;

        const coordsLatLng = clipped.map(p => frame.toLatLng(rotatePoint(p, cosInv, sinInv)));
        const numStr = String(num).padStart(2, '0');
        const lotName = `${blockCode} · ${prefix} ${numStr}`;

        const lotFeat = {
          id: makeId('exp_lote'),
          name: lotName,
          layerId,
          type: 'Polygon',
          coordinates: coordsLatLng,
          category: 'Lote Urbano',
          color: '#00E08A',
          style: {
            fillColor: '#00E08A',
            fillOpacity: 0.32,
            strokeColor: '#059669',
            strokeWidth: 1.5,
            showLabel: true,
            labelField: 'name'
          },
          properties: {
            tipo_urbano: 'lote',
            quadra: blockCode,
            lote: numStr,
            testada_m: `${(x1 - x0).toFixed(2)} m`,
            profundidade_m: `${(y1 - y0).toFixed(2)} m`
          },
          createdAt: now
        };
        lotFeat.properties = {
          ...lotFeat.properties,
          ...FeatureGeometryUtils.computeMetricProperties(lotFeat)
        };
        tagGroup(lotFeat, { groupId, tipo: 'quadra', papel: 'lote' });
        lots.push(lotFeat);
        num++;
      }
    }

    return lots;
  }

  /**
   * Gera um polígono de corredor (faixa paralela ao eixo com pontas retas e junções chanfradas).
   * @param {Array<[number, number]>} axisCoords
   * @param {number} halfWidthMeters
   * @returns {Array<[number, number]>|null}
   */
  static createCorridorPolygon(axisCoords, halfWidthMeters) {
    if (!Array.isArray(axisCoords) || axisCoords.length < 2 || !(halfWidthMeters > 0)) return null;
    const ptsLatLng = axisCoords.filter((p, idx) => {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
      if (idx === 0) return true;
      const prev = axisCoords[idx - 1];
      return Math.abs(p[0] - prev[0]) > 1e-9 || Math.abs(p[1] - prev[1]) > 1e-9;
    });
    if (ptsLatLng.length < 2) return null;

    const frame = createLocalFrame(ptsLatLng[0]);
    const pts = ptsLatLng.map(frame.toXY);

    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dy = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const ux = dx / len;
      const uy = dy / len;
      segs.push({ a: pts[i], b: pts[i + 1], dir: [ux, uy], normal: [-uy, ux] });
    }
    if (segs.length === 0) return null;

    const buildSide = (sign) => {
      const side = [];
      const first = segs[0];
      side.push([
        first.a[0] + sign * halfWidthMeters * first.normal[0],
        first.a[1] + sign * halfWidthMeters * first.normal[1]
      ]);

      for (let i = 0; i < segs.length - 1; i++) {
        const s1 = segs[i];
        const s2 = segs[i + 1];
        const p1 = [s1.b[0] + sign * halfWidthMeters * s1.normal[0], s1.b[1] + sign * halfWidthMeters * s1.normal[1]];
        const p2 = [s2.a[0] + sign * halfWidthMeters * s2.normal[0], s2.a[1] + sign * halfWidthMeters * s2.normal[1]];
        const inter = lineIntersection2D(p1, s1.dir, p2, s2.dir);
        if (inter) {
          const dist = Math.hypot(inter[0] - s1.b[0], inter[1] - s1.b[1]);
          if (dist <= halfWidthMeters * 2.5) {
            side.push(inter);
            continue;
          }
        }
        side.push(p1, p2);
      }

      const last = segs[segs.length - 1];
      side.push([
        last.b[0] + sign * halfWidthMeters * last.normal[0],
        last.b[1] + sign * halfWidthMeters * last.normal[1]
      ]);
      return side;
    };

    const left = buildSide(1);
    const right = buildSide(-1).reverse();
    const ring2D = [...left, ...right];
    if (ring2D.length < 3) return null;
    return ring2D.map(frame.toLatLng);
  }

  /**
   * Gera rua (caixa viária + pista de rolamento opcional + eixo tracejado) a partir de uma linha.
   * @param {Array<[number, number]>} axisCoords
   * @param {Object} opts
   * @returns {Array<Object>} Feições geradas
   */
  static generateStreetFromAxis(axisCoords, opts = {}) {
    const streetName = String(opts.streetName || 'Rua Projetada').trim() || 'Rua Projetada';
    const roadWidth = Math.max(2, Number(opts.roadWidth) || 9);
    const sidewalkRaw = Number(opts.sidewalkWidth);
    const sidewalkWidth = Number.isFinite(sidewalkRaw) && opts.sidewalkWidth !== '' && opts.sidewalkWidth != null ? Math.max(0, sidewalkRaw) : 2.5;
    const totalWidth = roadWidth + sidewalkWidth * 2;
    const streetsLayerId = opts.streetsLayerId || URBAN_LAYER_IDS.streets;
    const signageLayerId = opts.signageLayerId || URBAN_LAYER_IDS.signage;
    const includeCenterline = opts.includeCenterline !== false;
    const now = new Date().toISOString();
    const groupId = opts.groupId || makeId('grp_rua');
    const groupParams = { streetName, roadWidth, sidewalkWidth, includeCenterline };

    const created = [];

    if (sidewalkWidth > 0) {
      const corridorTotal = this.createCorridorPolygon(axisCoords, totalWidth / 2);
      if (corridorTotal) {
        const sidewalkFeat = {
          id: makeId('exp_calcada'),
          name: `${streetName} (Passeio)`,
          layerId: streetsLayerId,
          type: 'Polygon',
          coordinates: corridorTotal,
          category: 'Passeio / Calçada',
          color: '#94a3b8',
          style: {
            fillColor: '#cbd5e1',
            fillOpacity: 0.45,
            strokeColor: '#64748b',
            strokeWidth: 1.5,
            showLabel: false
          },
          properties: {
            tipo_urbano: 'calcada',
            nome_via: streetName,
            largura_total_m: `${totalWidth.toFixed(1)} m`,
            largura_calcada_m: `${sidewalkWidth.toFixed(1)} m`
          },
          createdAt: now
        };
        sidewalkFeat.properties = {
          ...sidewalkFeat.properties,
          ...FeatureGeometryUtils.computeMetricProperties(sidewalkFeat)
        };
        tagGroup(sidewalkFeat, { groupId, tipo: 'rua', papel: 'calcada' });
        created.push(sidewalkFeat);
      }
    }

    const roadPoly = this.createCorridorPolygon(axisCoords, roadWidth / 2);
    if (roadPoly) {
      const roadFeat = {
        id: makeId('exp_rua'),
        name: streetName,
        layerId: streetsLayerId,
        type: 'Polygon',
        coordinates: roadPoly,
        category: 'Via Urbana',
        color: '#475569',
        style: {
          fillColor: '#334155',
          fillOpacity: 0.78,
          strokeColor: '#1e293b',
          strokeWidth: 1.5,
          showLabel: true,
          labelField: 'name'
        },
        properties: {
          tipo_urbano: 'rua',
          nome_via: streetName,
          largura_pista_m: `${roadWidth.toFixed(1)} m`,
          largura_calcada_m: `${sidewalkWidth.toFixed(1)} m`,
          largura_total_m: `${totalWidth.toFixed(1)} m`
        },
        createdAt: now
      };
      roadFeat.properties = {
        ...roadFeat.properties,
        ...FeatureGeometryUtils.computeMetricProperties(roadFeat)
      };
      tagGroup(roadFeat, { groupId, tipo: 'rua', papel: 'pista' });
      created.push(roadFeat);
    }

    // O eixo é sempre criado: é o MESTRE da rua (editar seus vértices regera pista e calçadas).
    if (Array.isArray(axisCoords) && axisCoords.length >= 2) {
      const lineFeat = {
        id: makeId('exp_eixo'),
        name: `Eixo · ${streetName}`,
        layerId: includeCenterline ? signageLayerId : streetsLayerId,
        type: 'LineString',
        coordinates: axisCoords.map(p => [p[0], p[1]]),
        category: includeCenterline ? 'Sinalização Horizontal' : 'Eixo Viário',
        color: includeCenterline ? '#facc15' : '#94a3b8',
        style: includeCenterline
          ? { strokeColor: '#facc15', strokeWidth: 2, strokeDashArray: '8, 6', showLabel: false }
          : { strokeColor: '#94a3b8', strokeWidth: 1, strokeDashArray: '2, 5', showLabel: false },
        properties: {
          tipo_urbano: 'sinalizacao_horizontal',
          subtipo: 'linha_eixo_tracejada',
          nome_via: streetName
        },
        createdAt: now
      };
      lineFeat.properties = {
        ...lineFeat.properties,
        ...FeatureGeometryUtils.computeMetricProperties(lineFeat)
      };
      tagGroup(lineFeat, { groupId, tipo: 'rua', papel: 'mestre', params: groupParams });
      created.push(lineFeat);
    }

    return created;
  }

  /**
   * Cria uma placa de sinalização vertical (Point) com ícone, cor e rotação.
   */
  static createTrafficSign(coord, opts = {}) {
    if (!Array.isArray(coord) || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return null;
    const typeKey = TRAFFIC_SIGN_CATALOG[opts.signType] ? opts.signType : 'pare';
    const spec = TRAFFIC_SIGN_CATALOG[typeKey];
    const rotation = Number.isFinite(Number(opts.rotation)) ? Number(opts.rotation) : 0;
    const detail = String(opts.detail || '').trim();
    const label = detail ? `${spec.label} · ${detail}` : spec.label;

    const sign = {
      id: makeId('exp_placa'),
      name: label,
      layerId: opts.layerId || URBAN_LAYER_IDS.signage,
      type: 'Point',
      coordinates: [coord[0], coord[1]],
      category: 'Sinalização Vertical',
      color: spec.color,
      style: {
        fillColor: spec.color,
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWidth: 2,
        markerIcon: spec.icon,
        markerSize: spec.size,
        markerRotation: rotation,
        showLabel: true,
        labelField: 'name'
      },
      properties: {
        tipo_urbano: 'sinalizacao_vertical',
        codigo_placa: typeKey,
        complemento: detail,
        orientacao_graus: rotation
      },
      createdAt: new Date().toISOString()
    };
    return tagGroup(sign, {
      groupId: opts.groupId || makeId('grp_placa'),
      tipo: 'placa',
      papel: 'mestre',
      params: { signType: typeKey, detail, rotation }
    });
  }

  /**
   * Cria uma planta em VISTA EM PLANTA: mestre (Point, centro/tronco) + copa (Polygon em metros)
   * + traços internos (LineString). Tudo cresce/encolhe com o zoom, pois está em escala real.
   * @param {[number, number]} coord [lat, lng]
   * @param {Object} opts { plantType, diameter (m), layerId, groupId }
   * @returns {Array<Object>} [mestre, copa, ...detalhes] ou [] se a coordenada for inválida
   */
  static createVegetation(coord, opts = {}) {
    if (!Array.isArray(coord) || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return [];
    const typeKey = VEGETATION_CATALOG[opts.plantType] ? opts.plantType : 'arvore_copa';
    const spec = VEGETATION_CATALOG[typeKey];
    const raw = Number(opts.diameter);
    const { min, max } = VEGETATION_DIAMETER_RANGE;
    const diameter = Number.isFinite(raw) && raw > 0 ? Math.min(max, Math.max(min, raw)) : spec.diameter;
    const r = diameter / 2;
    const layerId = opts.layerId || URBAN_LAYER_IDS.vegetation;
    const groupId = opts.groupId || makeId('grp_veg');
    const now = new Date().toISOString();
    const frame = createLocalFrame([coord[0], coord[1]]);
    const toLL = ([x, y]) => frame.toLatLng([x, y]);

    const master = {
      id: makeId('exp_veg'),
      name: spec.label,
      layerId,
      type: 'Point',
      coordinates: [coord[0], coord[1]],
      category: 'Vegetação',
      color: spec.color,
      style: {
        fillColor: '#7c4a1e', fillOpacity: 1, strokeColor: '#ffffff', strokeWidth: 1,
        markerIcon: 'pin', markerSize: 7, showLabel: false
      },
      properties: { tipo_urbano: 'vegetacao', especie: typeKey, diametro_copa_m: `${diameter.toFixed(1)} m` },
      createdAt: now
    };
    tagGroup(master, { groupId, tipo: 'vegetacao', papel: 'mestre', params: { plantType: typeKey, diameter } });
    const created = [master];

    const canopy = {
      id: makeId('exp_copa'),
      name: `${spec.label} (copa)`,
      layerId,
      type: 'Polygon',
      coordinates: vegetationOutline(spec.forma, r).map(toLL),
      category: 'Vegetação',
      color: spec.color,
      style: {
        fillColor: spec.color,
        fillOpacity: spec.forma === 'mancha' ? 0.25 : 0.4,
        strokeColor: spec.color,
        strokeWidth: 1.5,
        ...(spec.forma === 'mancha' ? { strokeDashArray: '4, 3' } : {}),
        showLabel: false
      },
      properties: { tipo_urbano: 'vegetacao_copa', especie: typeKey },
      createdAt: now
    };
    canopy.properties = { ...canopy.properties, ...FeatureGeometryUtils.computeMetricProperties(canopy) };
    tagGroup(canopy, { groupId, tipo: 'vegetacao', papel: 'copa' });
    created.push(canopy);

    vegetationDetails(spec.detalhe, r).forEach((seg, i) => {
      const line = {
        id: makeId('exp_ramo'),
        name: `${spec.label} (detalhe ${i + 1})`,
        layerId,
        type: 'LineString',
        coordinates: seg.map(toLL),
        category: 'Vegetação',
        color: spec.color,
        style: { strokeColor: spec.color, strokeWidth: 1, showLabel: false },
        properties: { tipo_urbano: 'vegetacao_detalhe', especie: typeKey },
        createdAt: now
      };
      tagGroup(line, { groupId, tipo: 'vegetacao', papel: 'detalhe' });
      created.push(line);
    });
    return created;
  }

  /**
   * Gera faixa de pedestres (zebra) ao longo de uma linha transversal à via.
   * @param {Array<[number, number]>} lineCoords Pelo menos 2 pontos definindo a travessia
   * @param {Object} opts
   * @param {number} [opts.crosswalkDepth=3.0] Comprimento de cada barra no sentido da via (m)
   * @param {number} [opts.stripeWidth=0.45] Largura da barra branca (m)
   * @param {number} [opts.gapWidth=0.45] Espaço entre barras (m)
   */
  static createCrosswalk(lineCoords, opts = {}) {
    if (!Array.isArray(lineCoords) || lineCoords.length < 2) return [];
    const pStart = lineCoords[0];
    const pEnd = lineCoords[lineCoords.length - 1];
    if (!Array.isArray(pStart) || !Array.isArray(pEnd)) return [];

    const depth = Math.max(1.2, Number(opts.crosswalkDepth) || 3.0);
    const stripeW = Math.max(0.25, Number(opts.stripeWidth) || 0.45);
    const gapW = Math.max(0.25, Number(opts.gapWidth) || 0.45);
    const layerId = opts.layerId || URBAN_LAYER_IDS.signage;

    const frame = createLocalFrame(pStart);
    const a = frame.toXY(pStart);
    const b = frame.toXY(pEnd);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const totalLen = Math.hypot(dx, dy);
    if (totalLen < 1) return [];

    const ux = dx / totalLen;
    const uy = dy / totalLen;
    const nx = -uy;
    const ny = ux;
    const halfD = depth / 2;

    const step = stripeW + gapW;
    const count = Math.max(2, Math.floor((totalLen + gapW) / step));
    const stripes = [];
    const now = new Date().toISOString();
    const groupId = opts.groupId || makeId('grp_faixa');

    // Linha-guia: MESTRE da faixa (mover/redimensionar a linha regera as barras)
    const guide = {
      id: makeId('exp_faixa_eixo'),
      name: 'Linha da Faixa de Pedestres',
      layerId,
      type: 'LineString',
      coordinates: [[pStart[0], pStart[1]], [pEnd[0], pEnd[1]]],
      category: 'Sinalização Horizontal',
      color: '#e2e8f0',
      style: { strokeColor: '#e2e8f0', strokeWidth: 1, strokeDashArray: '3, 4', showLabel: false },
      properties: { tipo_urbano: 'sinalizacao_horizontal', subtipo: 'linha_faixa_pedestres' },
      createdAt: now
    };
    guide.properties = { ...guide.properties, ...FeatureGeometryUtils.computeMetricProperties(guide) };
    tagGroup(guide, { groupId, tipo: 'faixa', papel: 'mestre', params: { crosswalkDepth: depth } });

    for (let i = 0; i < count; i++) {
      const s0 = i * step;
      const s1 = Math.min(totalLen, s0 + stripeW);
      if (s1 - s0 < 0.15) continue;

      const c0 = [a[0] + ux * s0, a[1] + uy * s0];
      const c1 = [a[0] + ux * s1, a[1] + uy * s1];
      const poly2D = [
        [c0[0] - nx * halfD, c0[1] - ny * halfD],
        [c1[0] - nx * halfD, c1[1] - ny * halfD],
        [c1[0] + nx * halfD, c1[1] + ny * halfD],
        [c0[0] + nx * halfD, c0[1] + ny * halfD]
      ];
      const coords = poly2D.map(frame.toLatLng);
      const feat = {
        id: makeId('exp_faixa'),
        name: `Faixa Pedestres #${i + 1}`,
        layerId,
        type: 'Polygon',
        coordinates: coords,
        category: 'Sinalização Horizontal',
        color: '#ffffff',
        style: {
          fillColor: '#ffffff',
          fillOpacity: 0.92,
          strokeColor: '#cbd5e1',
          strokeWidth: 1,
          showLabel: false
        },
        properties: {
          tipo_urbano: 'sinalizacao_horizontal',
          subtipo: 'faixa_pedestres'
        },
        createdAt: now
      };
      tagGroup(feat, { groupId, tipo: 'faixa', papel: 'barra' });
      stripes.push(feat);
    }

    return [guide, ...stripes];
  }

  /**
   * Converte uma feição poligonal existente em Quadra padrão na camada Quadras.
   */
  static formatAsBlock(feature, { blockCode = 'Q-01', layerId = URBAN_LAYER_IDS.blocks, auto = false, groupId = null } = {}) {
    if (!feature || feature.type !== 'Polygon') return null;
    const copy = {
      ...JSON.parse(JSON.stringify(feature)),
      // O motor entrega o polígono desenhado SEM id: sem ele a quadra não renderiza nem persiste
      id: feature.id || makeId('exp_quadra'),
      name: `Quadra ${blockCode}`,
      layerId,
      category: 'Quadra Urbana',
      color: '#6366f1',
      style: {
        ...(feature.style || {}),
        fillColor: '#6366f1',
        fillOpacity: 0.22,
        strokeColor: '#4f46e5',
        strokeWidth: 2.5,
        showLabel: true,
        labelField: 'name'
      },
      properties: {
        ...(feature.properties || {}),
        tipo_urbano: 'quadra',
        quadra: blockCode,
        ...(auto ? { deteccao: 'auto' } : {})
      }
    };
    copy.properties = {
      ...copy.properties,
      ...FeatureGeometryUtils.computeMetricProperties(copy)
    };
    // MESTRE da quadra: seus parâmetros de subdivisão (se houver) regeram os lotes
    tagGroup(copy, {
      groupId: groupId || makeId('grp_quadra'),
      tipo: 'quadra',
      papel: 'mestre',
      params: { quadra: blockCode, subdivisao: null }
    });
    return copy;
  }
}
