/* ==========================================================================
   ConecteMapas - UrbanRoadNetwork (Experimental)
   Rede viária: junta todas as ruas (eixos paramétricos) numa superfície contínua, com os
   cruzamentos resolvidos e as esquinas concordadas. A geometria é do kit
   (`montarRedeCorredores`); aqui fica só o que é do app: quais feições são ruas, as larguras,
   a projeção para metros e o formato das feições geradas.
   Sem DOM: o controlador (RoadNetworkController) decide quando refazer e grava.
   ========================================================================== */

import { montarRedeCorredores } from '@thibezer/ui-components-kit/blocos';
import { Geodesy } from './Geodesy.js';
import { readGroup } from './UrbanGenerator.js';

/** Marca das feições geradas pela rede (valor = papel: 'pista' ou 'calcada'). */
export const NETWORK_PROP = 'rede_viaria';

export const CORNER_SHAPES = ['arco', 'chanfro', 'vivo'];

/**
 * Padrões da rede. Raio do alinhamento = raio do meio-fio menos a calçada padrão (2,5 m),
 * para o passeio manter a largura em volta da esquina.
 */
export const NETWORK_DEFAULTS = Object.freeze({
  curbRadius: 6,
  lotCorner: 'arco',
  lotRadius: 3.5,
  snap: 4,
  ajustes: []
});

const PAPEIS = { pista: 'pista', calcada: 'calcada' };

const LOOK = {
  pista: {
    name: 'Pista · rede viária', category: 'Via Urbana', tipo: 'rua', color: '#334155',
    style: { fillColor: '#334155', fillOpacity: 0.78, strokeColor: '#1e293b', strokeWidth: 1.5, showLabel: false }
  },
  calcada: {
    name: 'Passeio · rede viária', category: 'Passeio / Calçada', tipo: 'calcada', color: '#cbd5e1',
    style: { fillColor: '#cbd5e1', fillOpacity: 0.45, strokeColor: '#64748b', strokeWidth: 1.5, showLabel: false }
  }
};

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const clamp = (v, min, max, fallback) => Math.min(max, Math.max(min, num(v, fallback)));

export const isNetworkFeature = (f) => !!f?.properties?.[NETWORK_PROP];

/** Eixos (mestres) das ruas paramétricas. */
export function streetMasters(features) {
  return (features || []).filter((f) => {
    const g = readGroup(f);
    return g && g.tipo === 'rua' && g.papel === 'mestre' && f.type === 'LineString' && Array.isArray(f.coordinates);
  });
}

/** Configuração saneada (raios em m, ajustes com ponto [lat, lng]). */
export function sanitizeConfig(cfg) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const ajustes = (Array.isArray(c.ajustes) ? c.ajustes : [])
    .filter((a) => a && Array.isArray(a.ponto) && Number.isFinite(Number(a.ponto[0])) && Number.isFinite(Number(a.ponto[1])))
    .slice(0, 500)
    .map((a) => ({
      ponto: [Number(a.ponto[0]), Number(a.ponto[1])],
      raio: clamp(a.raio, 0, 100, 0),
      canto: CORNER_SHAPES.includes(a.canto) ? a.canto : 'arco',
      papel: a.papel === PAPEIS.calcada ? PAPEIS.calcada : PAPEIS.pista
    }));
  return {
    curbRadius: clamp(c.curbRadius, 0, 100, NETWORK_DEFAULTS.curbRadius),
    lotCorner: CORNER_SHAPES.includes(c.lotCorner) ? c.lotCorner : NETWORK_DEFAULTS.lotCorner,
    lotRadius: clamp(c.lotRadius, 0, 100, NETWORK_DEFAULTS.lotRadius),
    snap: clamp(c.snap, 0, 50, NETWORK_DEFAULTS.snap),
    ajustes
  };
}

/** Configuração gravada nas feições da rede (todas levam a mesma); sem rede, os padrões. */
export function readNetworkConfig(features) {
  const f = (features || []).find(isNetworkFeature);
  let raw = f?.properties?.rede_config;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  return sanitizeConfig(raw);
}

/** Larguras da rua (as mesmas regras do bloco 'rua'). */
function streetWidths(master) {
  const p = readGroup(master)?.params || {};
  const road = clamp(p.roadWidth, 2, 60, 9);
  const side = clamp(p.sidewalkWidth, 0, 15, 2.5);
  return { road, side };
}

/** Assinatura do que gera a rede: muda quando um eixo, uma largura ou a configuração muda. */
export function networkSignature(masters, config) {
  const parts = masters
    .map((m) => {
      const { road, side } = streetWidths(m);
      const pts = m.coordinates.map((p) => `${num(p[0], 0).toFixed(8)},${num(p[1], 0).toFixed(8)}`).join(';');
      return `${m.id}|${road}|${side}|${pts}`;
    })
    .sort();
  return `v1#${JSON.stringify(sanitizeConfig(config))}#${parts.join('#')}`;
}

/** Plano local em metros (x leste, y norte) em volta do centro dos pontos. */
function createFrame(points) {
  let lat = 0;
  let lng = 0;
  for (const p of points) { lat += p[0]; lng += p[1]; }
  const n = points.length || 1;
  const refLat = lat / n;
  const refLng = lng / n;
  const per = Geodesy.metersPerDegree(refLat);
  const lngScale = Math.max(per.lng, 1);
  return {
    toXY: ([la, ln]) => [(ln - refLng) * lngScale, (la - refLat) * per.lat],
    toLatLng: ([x, y]) => [refLat + y / per.lat, refLng + x / lngScale]
  };
}

/**
 * Monta a rede a partir das ruas.
 * @returns {{ok:true, features:Object[], corners:Object[], nodes:Object[], sig:string, warnings:string[]} | {ok:false, reason:string}}
 */
export function buildNetwork(features, config, { layerId } = {}) {
  const cfg = sanitizeConfig(config);
  const masters = streetMasters(features);
  const sig = networkSignature(masters, cfg);
  if (masters.length === 0) return { ok: true, features: [], corners: [], nodes: [], sig, warnings: [] };

  const allPoints = masters.flatMap((m) => m.coordinates.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
  if (allPoints.length < 2) return { ok: false, reason: 'eixos sem coordenadas válidas' };
  const frame = createFrame(allPoints);

  const eixos = masters.map((m) => {
    const { road, side } = streetWidths(m);
    const faixas = [{ papel: PAPEIS.pista, largura: road }];
    if (side > 0) faixas.push({ papel: PAPEIS.calcada, largura: road + side * 2 });
    return { id: m.id, pontos: m.coordinates.map(frame.toXY), faixas };
  });
  const r = montarRedeCorredores(eixos, {
    papeis: [
      { papel: PAPEIS.pista, raio: cfg.curbRadius, canto: 'arco' },
      { papel: PAPEIS.calcada, raio: cfg.lotRadius, canto: cfg.lotCorner }
    ],
    colarPontas: cfg.snap,
    ajustes: cfg.ajustes.map((a) => ({ ponto: frame.toXY(a.ponto), raio: a.raio, canto: a.canto, papel: a.papel }))
  });
  if (!r.ok) return { ok: false, reason: r.detalhe || r.motivo };

  const configJson = JSON.stringify(cfg);
  const out = [];
  for (const sup of r.superficies) {
    const look = LOOK[sup.papel];
    if (!look) continue;
    sup.poligonos.forEach((pol, i) => {
      const ext = pol.exterior.map(frame.toLatLng);
      const holes = pol.furos.map((h) => h.map(frame.toLatLng));
      const area = Math.abs(ringArea(pol.exterior)) - pol.furos.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      out.push({
        id: `rede_${sup.papel}_${i + 1}`,
        type: 'Polygon',
        coordinates: holes.length ? [ext, ...holes] : ext,
        name: look.name,
        layerId,
        category: look.category,
        color: look.color,
        style: { ...look.style },
        properties: {
          tipo_urbano: look.tipo,
          [NETWORK_PROP]: sup.papel,
          rede_sig: sig,
          rede_config: configJson,
          area_m2: `${area.toFixed(1)} m²`
        }
      });
    });
  }
  const corners = r.cantos.map((c) => ({
    papel: c.papel,
    latlng: frame.toLatLng(c.ponto),
    raio: c.raio,
    raioPedido: c.raioPedido,
    canto: c.canto,
    ajuste: c.ajuste
  }));
  const nodes = r.nos.map((n) => ({ latlng: frame.toLatLng(n.ponto), eixos: n.eixos, ramos: n.ramos }));
  return { ok: true, features: out, corners, nodes, sig, warnings: r.avisos };
}

function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Distância aproximada em metros entre dois [lat, lng]. */
export function distanceMeters(a, b) {
  const per = Geodesy.metersPerDegree((a[0] + b[0]) / 2);
  return Math.hypot((a[0] - b[0]) * per.lat, (a[1] - b[1]) * per.lng);
}

/** A esquina mais próxima do ponto (até `maxMeters`), ou null. */
export function nearestCorner(corners, latlng, maxMeters = 15) {
  let best = null;
  let bestD = Infinity;
  for (const c of corners || []) {
    const d = distanceMeters(c.latlng, latlng);
    if (d < bestD && d <= maxMeters) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/**
 * Configuração com o ajuste de uma esquina trocado (ou removido, com `raio` null).
 * O ponto gravado é o vértice da esquina (chave estável para o kit).
 */
export function withCornerAdjust(config, corner, { raio, canto } = {}) {
  const cfg = sanitizeConfig(config);
  const others = cfg.ajustes.filter((a) => !(a.papel === corner.papel && distanceMeters(a.ponto, corner.latlng) < 0.5));
  if (raio == null) return { ...cfg, ajustes: others };
  return { ...cfg, ajustes: [...others, { ponto: [corner.latlng[0], corner.latlng[1]], raio: clamp(raio, 0, 100, 0), canto: CORNER_SHAPES.includes(canto) ? canto : 'arco', papel: corner.papel }] };
}
