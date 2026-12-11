/* ==========================================================================
   ConecteMapas - UrbanRoadNetwork (Experimental)
   Rede viária: junta todas as ruas (eixos paramétricos) numa superfície contínua, com os
   cruzamentos resolvidos e as esquinas concordadas. A geometria é do kit
   (`montarRedeCorredores`); aqui fica só o que é do app: quais feições são ruas, as larguras,
   a projeção para metros e o formato das feições geradas.
   Sem DOM: o controlador (RoadNetworkController) decide quando refazer e grava.
   ========================================================================== */

import { faixaDeLinha, montarRedeCorredores, trechoDaLinha } from '@thibezer/ui-components-kit/blocos';
import { Geodesy } from './Geodesy.js';
import { readGroup } from './UrbanGenerator.js';
import { centerlineStyle } from './UrbanBlocks.js';

/** Marca das feições geradas pela rede (valor = papel: 'pista' ou 'calcada'). */
export const NETWORK_PROP = 'rede_viaria';

export const CORNER_SHAPES = ['arco', 'chanfro', 'vivo'];

/**
 * Padrões da rede. Com `lotFollow`, o raio do alinhamento é derivado pelo kit em cada esquina (raio do meio-fio
 * menos a largura do passeio ali), para o passeio manter a largura na curva; `lotRadius` só vale com ele desligado.
 */
export const NETWORK_DEFAULTS = Object.freeze({
  curbRadius: 6,
  lotCorner: 'arco',
  lotRadius: 3.5,
  lotFollow: true,
  snap: 4,
  /** Faixas de pedestres automáticas em cada braço de cruzamento. */
  crosswalks: true,
  /** Profundidade da faixa de pedestres, no sentido da via (m). */
  crosswalkWidth: 4,
  /** Linha de retenção antes da faixa, na mão que chega ao cruzamento. */
  stopLines: true,
  ajustes: []
});

/** Medidas fixas da sinalização (m). */
const STRIPE_M = 0.5;
const STRIPE_GAP_M = 0.5;
const STRIPE_INSET_M = 0.3;
const STOP_DEPTH_M = 0.4;
const STOP_GAP_M = 1;
/** Ponte que liga as barras da zebra num polígono só (fina demais para aparecer). */
const BRIDGE_M = 0.01;

const PAPEIS = { pista: 'pista', calcada: 'calcada' };

const LOOK = {
  pista: {
    name: 'Pista · rede viária', category: 'Via Urbana', tipo: 'rua', color: '#334155',
    style: { fillColor: '#334155', fillOpacity: 0.78, strokeColor: '#1e293b', strokeWidth: 1.5, showLabel: false }
  },
  ciclovia: {
    name: 'Ciclovia · rede viária', category: 'Ciclovia', tipo: 'ciclovia', color: '#dc2626',
    style: { fillColor: '#dc2626', fillOpacity: 0.7, strokeColor: '#991b1b', strokeWidth: 1, showLabel: false }
  },
  faixa: {
    name: 'Faixa de pedestres · rede viária', category: 'Sinalização Horizontal', tipo: 'sinalizacao_horizontal', subtipo: 'faixa_pedestres', color: '#ffffff',
    style: { fillColor: '#ffffff', fillOpacity: 0.92, strokeColor: '#ffffff', strokeWidth: 0, showLabel: false }
  },
  retencao: {
    name: 'Linha de retenção · rede viária', category: 'Sinalização Horizontal', tipo: 'sinalizacao_horizontal', subtipo: 'linha_retencao', color: '#ffffff',
    style: { fillColor: '#ffffff', fillOpacity: 0.95, strokeColor: '#e2e8f0', strokeWidth: 1, showLabel: false }
  },
  eixo: {
    name: 'Eixo tracejado · rede viária', category: 'Sinalização Horizontal', tipo: 'sinalizacao_horizontal', subtipo: 'linha_eixo_tracejada', color: '#facc15',
    style: { ...centerlineStyle() }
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
    lotFollow: c.lotFollow === undefined ? NETWORK_DEFAULTS.lotFollow : c.lotFollow === true,
    snap: clamp(c.snap, 0, 50, NETWORK_DEFAULTS.snap),
    crosswalks: c.crosswalks === undefined ? NETWORK_DEFAULTS.crosswalks : c.crosswalks === true,
    crosswalkWidth: clamp(c.crosswalkWidth, 1, 10, NETWORK_DEFAULTS.crosswalkWidth),
    stopLines: c.stopLines === undefined ? NETWORK_DEFAULTS.stopLines : c.stopLines === true,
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

/**
 * Larguras da rua (as mesmas regras do bloco 'rua'). A ciclovia fica entre a pista e a calçada, de cada lado
 * (esquerda/direita no sentido em que o eixo foi desenhado); o leito (pista + ciclovias) é o que leva o meio-fio.
 */
export function streetWidths(master) {
  const p = readGroup(master)?.params || {};
  const road = clamp(p.roadWidth, 2, 60, 9);
  const side = clamp(p.sidewalkWidth, 0, 15, 2.5);
  const bikeLeft = clamp(p.bikeLeft, 0, 6, 0);
  const bikeRight = clamp(p.bikeRight, 0, 6, 0);
  return { road, side, bikeLeft, bikeRight };
}

/** Eixo tracejado da rua: ligado ou não, e o estilo (traço, vão e espessura) vindos dos parâmetros do bloco. */
export function centerlineOf(master) {
  const p = readGroup(master)?.params || {};
  return {
    on: p.includeCenterline !== false,
    dashLength: clamp(p.dashLength, 0, 20, 3),
    dashGap: clamp(p.dashGap, 0.5, 30, 4),
    lineWidth: clamp(p.lineWidth, 0, 1, 0.15),
    noPassLength: clamp(p.noPassLength, 0, 60, 15),
    noPassDouble: p.noPassDouble === true
  };
}
const centerlineKey = (m) => { const c = centerlineOf(m); return c.on ? `${c.dashLength}/${c.dashGap}/${c.lineWidth}/${c.noPassLength}/${c.noPassDouble ? 2 : 1}` : 'off'; };

/** Assinatura do que gera a rede: muda quando um eixo, uma largura ou a configuração muda. */
export function networkSignature(masters, config) {
  const parts = masters
    .map((m) => {
      const { road, side, bikeLeft, bikeRight } = streetWidths(m);
      const pts = m.coordinates.map((p) => `${num(p[0], 0).toFixed(8)},${num(p[1], 0).toFixed(8)}`).join(';');
      return `${m.id}|${road}|${side}|${bikeLeft}|${bikeRight}|${centerlineKey(m)}|${pts}`;
    })
    .sort();
  return `v5#${JSON.stringify(sanitizeConfig(config))}#${parts.join('#')}`;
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
export function buildNetwork(features, config, { layerId, signageLayerId } = {}) {
  const cfg = sanitizeConfig(config);
  const masters = streetMasters(features);
  const sig = networkSignature(masters, cfg);
  if (masters.length === 0) return { ok: true, features: [], corners: [], nodes: [], sig, warnings: [] };

  const allPoints = masters.flatMap((m) => m.coordinates.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
  if (allPoints.length < 2) return { ok: false, reason: 'eixos sem coordenadas válidas' };
  const frame = createFrame(allPoints);

  const widths = new Map();
  const centerlines = new Map(masters.map((m) => [m.id, centerlineOf(m)]));
  const eixos = masters.map((m) => {
    const w = streetWidths(m);
    widths.set(m.id, w);
    const leito = w.road + w.bikeLeft + w.bikeRight;
    const desloc = (w.bikeLeft - w.bikeRight) / 2;
    const faixas = [{ papel: PAPEIS.pista, largura: leito, deslocamento: desloc }];
    if (w.side > 0) faixas.push({ papel: PAPEIS.calcada, largura: leito + w.side * 2, deslocamento: desloc });
    return { id: m.id, pontos: m.coordinates.map(frame.toXY), faixas };
  });
  const r = montarRedeCorredores(eixos, {
    papeis: [
      { papel: PAPEIS.pista, raio: cfg.curbRadius, canto: 'arco' },
      cfg.lotFollow
        ? { papel: PAPEIS.calcada, raio: 0, canto: cfg.lotCorner, acompanha: PAPEIS.pista }
        : { papel: PAPEIS.calcada, raio: cfg.lotRadius, canto: cfg.lotCorner }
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
  out.push(...markings(r, widths, centerlines, cfg, frame, { sig, configJson, layerId, signageLayerId: signageLayerId || layerId }));
  tagPanelGroups(out);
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

/** Agrupa feições da rede por camada e tipo para o painel de camadas (`ui-camadas`), sem virar bloco do canvas. */
function tagPanelGroups(features) {
  const buckets = new Map();
  for (const f of features) {
    const kind = f?.properties?.[NETWORK_PROP];
    if (!kind) continue;
    const key = kind === 'pista' || kind === 'calcada' ? 'rede_pavimento' : `rede_${kind}`;
    const bucketKey = `${f.layerId || ''}::${key}`;
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, { id: bucketKey, list: [] });
    buckets.get(bucketKey).list.push(f);
  }
  for (const { id, list } of buckets.values()) {
    if (list.length < 2) continue;
    const pistaIdx = list.findIndex((f) => f.properties?.[NETWORK_PROP] === 'pista');
    const masterIdx = pistaIdx >= 0 ? pistaIdx : 0;
    list.forEach((f, idx) => {
      f.properties.grupo_id = id;
      f.properties.grupo_tipo = 'rede_viaria';
      f.properties.grupo_papel = idx === masterIdx ? 'mestre' : 'membro';
    });
  }
}

/** Feição gerada pela rede (mesmo formato das superfícies). */
function networkFeature(id, kind, coordinates, { sig, configJson, layerId }, extra = {}) {
  const look = LOOK[kind];
  return {
    id,
    type: 'Polygon',
    coordinates,
    name: look.name,
    layerId,
    category: look.category,
    color: look.color,
    style: { ...look.style },
    properties: {
      tipo_urbano: look.tipo,
      ...(look.subtipo ? { subtipo: look.subtipo } : {}),
      [NETWORK_PROP]: kind,
      rede_sig: sig,
      rede_config: configJson,
      ...extra
    }
  };
}

/** Interseção de um intervalo com os trechos livres. */
function clipToStretches([a, b], stretches) {
  return stretches.map(([x, y]) => [Math.max(a, x), Math.min(b, y)]).filter(([x, y]) => y - x > 1e-6);
}

/** Une intervalos que se tocam ou sobrepõem. */
function mergeIntervals(list) {
  const sorted = [...list].sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** O intervalo menos os intervalos (já unidos e ordenados) de `cut`. */
function subtractIntervals([a, b], cut) {
  const out = [];
  let at = a;
  for (const [x, y] of cut) {
    if (y <= at || x >= b) continue;
    if (x > at) out.push([at, x]);
    at = Math.max(at, y);
  }
  if (at < b) out.push([at, b]);
  return out;
}

/** Linha paralela à esquerda (+) ou direita (-) a `off` m; vértices pela média das normais dos segmentos vizinhos. */
function offsetLine(pts, off) {
  const normal = (p, q) => {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  return pts.map((p, i) => {
    const n1 = i > 0 ? normal(pts[i - 1], p) : normal(p, pts[i + 1]);
    const n2 = i < pts.length - 1 ? normal(p, pts[i + 1]) : n1;
    let nx = n1[0] + n2[0];
    let ny = n1[1] + n2[1];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    const k = off / Math.max(0.3, nx * n1[0] + ny * n1[1]);
    return [p[0] + nx * k, p[1] + ny * k];
  });
}

/** Feição de linha gerada pela rede (eixo tracejado). */
function lineFeature(id, kind, coordinates, { sig, configJson, layerId }, style, extra = {}) {
  const look = LOOK[kind];
  return {
    id,
    type: 'LineString',
    coordinates,
    name: look.name,
    layerId,
    category: look.category,
    color: look.color,
    style: { ...look.style, ...style },
    properties: {
      tipo_urbano: look.tipo,
      subtipo: look.subtipo,
      [NETWORK_PROP]: kind,
      rede_sig: sig,
      rede_config: configJson,
      ...extra
    }
  };
}

/** Comprimento de uma linha em metros (plano local). */
function lineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

/**
 * Trechos livres [de, ate] (m do início) de um eixo, fora das esquinas dos nós por onde ele passa
 * e de `extra` m depois delas (onde fica a faixa de pedestres).
 */
function freeStretches(eixoId, total, nodes, extra = 0) {
  const cuts = [];
  for (const no of nodes) {
    for (const ramo of no.ramos) {
      if (ramo.eixoId !== eixoId) continue;
      const rec = ramo.recuos.find((x) => x.papel === PAPEIS.pista);
      const fim = rec ? rec.posicao + (ramo.sentido === 'adiante' ? extra : -extra) : (ramo.sentido === 'adiante' ? total : 0);
      cuts.push(ramo.sentido === 'adiante' ? [ramo.distancia, fim] : [fim, ramo.distancia]);
    }
  }
  cuts.sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = 0;
  for (const [a, b] of cuts) {
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (total > at) out.push([at, total]);
  return out.filter(([a, b]) => b - a > 0.5);
}

/** Retângulo no braço: de `d0` a `d1` m do nó (ao longo da via) e de `m0` a `m1` m na normal esquerda. */
function armRect(rec, d0, d1, m0, m1) {
  const [px, py] = rec.ponto;
  const [dx, dy] = rec.direcao;
  const nx = -dy;
  const ny = dx;
  const base = rec.distancia;
  const at = (d, m) => [px + dx * (d - base) + nx * m, py + dy * (d - base) + ny * m];
  return [at(d0, m0), at(d1, m0), at(d1, m1), at(d0, m1)];
}

/**
 * Zebra como UM polígono em pente: as barras (de `d0` a `d1` ao longo da via, nas posições laterais `starts`, largura
 * `w`) são ligadas por uma ponte de 1 cm junto a `d0`. Um anel só: clique, seleção e área funcionam como em qualquer
 * polígono, e a faixa é um item no painel em vez de uma feição por barra.
 */
function zebraRing(rec, d0, d1, starts, w) {
  const pts = [];
  const at = (d, m) => armRect(rec, d, d, m, m)[0];
  const last = starts.length - 1;
  pts.push(at(d0, starts[0]));
  starts.forEach((a, k) => {
    if (k > 0) pts.push(at(d0 + BRIDGE_M, a));
    pts.push(at(d1, a), at(d1, a + w));
    if (k < last) pts.push(at(d0 + BRIDGE_M, a + w));
  });
  pts.push(at(d0, starts[last] + w));
  return pts;
}

/**
 * Ciclovias (fora das esquinas), faixas de pedestres e linhas de retenção (em cada braço de cruzamento,
 * logo depois do fim da esquina). Tudo derivado da rede: muda a rua, muda a sinalização.
 */
function markings(r, widths, centerlines, cfg, frame, ctx) {
  const out = [];
  const ll = (ring) => ring.map(frame.toLatLng);
  // tudo o que é pintado sobre o leito vai para a Sinalização (acima da pista; na mesma camada, a ordem de desenho varia)
  const sctx = { ...ctx, layerId: ctx.signageLayerId };
  // ciclovias
  for (const eixo of r.eixos) {
    const w = widths.get(eixo.id);
    if (!w || (w.bikeLeft <= 0 && w.bikeRight <= 0)) continue;
    const stretches = freeStretches(eixo.id, lineLength(eixo.pontos), r.nos, cfg.crosswalks ? cfg.crosswalkWidth : 0);
    const lados = [['e', w.bikeLeft, w.road / 2 + w.bikeLeft / 2], ['d', w.bikeRight, -(w.road / 2 + w.bikeRight / 2)]];
    for (const [lado, larg, desloc] of lados) {
      if (larg <= 0) continue;
      stretches.forEach(([a, b], i) => {
        const trecho = trechoDaLinha(eixo.pontos, a, b);
        const anel = trecho && faixaDeLinha(trecho, desloc, larg);
        if (!anel) return;
        out.push(networkFeature(`rede_ciclovia_${eixo.id}_${lado}_${i + 1}`, 'ciclovia', ll(anel), sctx,
          { largura_m: `${larg.toFixed(2)} m`, comprimento_m: `${(b - a).toFixed(1)} m` }));
      });
    }
  }
  // eixo tracejado: fora das esquinas e das faixas, e acaba no limite da linha de retenção
  const beforeStop = (cfg.crosswalks ? cfg.crosswalkWidth : 0) + (cfg.stopLines ? STOP_GAP_M + STOP_DEPTH_M : 0);
  for (const eixo of r.eixos) {
    const cl = centerlines.get(eixo.id);
    if (!cl?.on) continue;
    const total = lineLength(eixo.pontos);
    const free = freeStretches(eixo.id, total, r.nos, beforeStop);
    // contínua (proibido ultrapassar): os `noPassLength` m que antecedem a retenção, em cada braço de cruzamento
    const solid = [];
    if (cl.noPassLength > 0) {
      for (const no of r.nos) {
        for (const ramo of no.ramos) {
          if (ramo.eixoId !== eixo.id) continue;
          const rec = ramo.recuos.find((x) => x.papel === PAPEIS.pista);
          if (!rec) continue;
          const adiante = ramo.sentido === 'adiante';
          const from = rec.posicao + (adiante ? beforeStop : -beforeStop);
          const to = from + (adiante ? cl.noPassLength : -cl.noPassLength);
          solid.push(...clipToStretches([Math.min(from, to), Math.max(from, to)], free));
        }
      }
    }
    const solidMerged = mergeIntervals(solid);
    const dashed = free.flatMap((iv) => subtractIntervals(iv, solidMerged)).filter(([x, y]) => y - x > 0.5);
    dashed.forEach(([a, b], i) => {
      const trecho = trechoDaLinha(eixo.pontos, a, b);
      if (!trecho || trecho.length < 2) return;
      out.push(lineFeature(`rede_eixo_${eixo.id}_${i + 1}`, 'eixo', trecho.map(frame.toLatLng), sctx,
        { ...centerlineStyle(cl.dashLength, cl.dashGap, cl.lineWidth) }, { comprimento_m: `${(b - a).toFixed(1)} m` }));
    });
    const half = (cl.lineWidth || 0.15) / 2 + 0.075;
    solidMerged.filter(([x, y]) => y - x > 0.3).forEach(([a, b], i) => {
      const trecho = trechoDaLinha(eixo.pontos, a, b);
      if (!trecho || trecho.length < 2) return;
      const lados = cl.noPassDouble ? [half, -half] : [0];
      lados.forEach((off, k) => {
        const pts = off === 0 ? trecho : offsetLine(trecho, off);
        out.push(lineFeature(`rede_eixo_continua_${eixo.id}_${i + 1}${lados.length > 1 ? `_${k + 1}` : ''}`, 'eixo', pts.map(frame.toLatLng), sctx,
          { ...centerlineStyle(cl.dashLength, cl.dashGap, cl.lineWidth, true) },
          { comprimento_m: `${(b - a).toFixed(1)} m`, subtipo: cl.noPassDouble ? 'linha_continua_dupla' : 'linha_continua' }));
      });
    });
  }
  if (!cfg.crosswalks && !cfg.stopLines) return out;
  const totals = new Map(r.eixos.map((e) => [e.id, lineLength(e.pontos)]));
  r.nos.forEach((no, ni) => {
    no.ramos.forEach((ramo, ri) => {
      const rec = ramo.recuos.find((x) => x.papel === PAPEIS.pista);
      const w = widths.get(ramo.eixoId);
      if (!rec || !w) return;
      const depth = cfg.crosswalkWidth;
      const need = rec.distancia + (cfg.crosswalks ? depth : 0) + (cfg.stopLines ? STOP_GAP_M + STOP_DEPTH_M : 0);
      // braço curto demais (outra esquina ou o fim da rua antes da sinalização caber): pula
      const room = ramo.sentido === 'adiante' ? (totals.get(ramo.eixoId) ?? 0) - ramo.distancia : ramo.distancia;
      if (need > room) return;
      const key = `${ni + 1}_${ri + 1}`;
      const [m0, m1] = rec.limites;
      let d = rec.distancia;
      if (cfg.crosswalks) {
        // barras centradas no leito, com folga mínima junto ao meio-fio
        const usable = m1 - m0 - 2 * STRIPE_INSET_M;
        const n = Math.floor((usable + STRIPE_GAP_M) / (STRIPE_M + STRIPE_GAP_M) + 1e-9);
        if (n > 0) {
          const start = m0 + (m1 - m0 - (n * STRIPE_M + (n - 1) * STRIPE_GAP_M)) / 2;
          const starts = Array.from({ length: n }, (_, k) => start + k * (STRIPE_M + STRIPE_GAP_M));
          out.push(networkFeature(`rede_faixa_${key}`, 'faixa', ll(zebraRing(rec, d, d + depth, starts, STRIPE_M)), sctx,
            { barras: String(n), largura_m: `${(m1 - m0).toFixed(1)} m`, profundidade_m: `${depth.toFixed(1)} m` }));
        }
        d += depth;
      }
      if (cfg.stopLines) {
        // mão que chega ao nó: à esquerda de quem olha para fora do nó (tráfego pela direita); só a pista de carros
        // (a pista de carros é simétrica ao eixo; as ciclovias ficam de fora)
        const ring = armRect(rec, d + STOP_GAP_M, d + STOP_GAP_M + STOP_DEPTH_M, 0, w.road / 2);
        out.push(networkFeature(`rede_retencao_${key}`, 'retencao', ll(ring), sctx));
      }
    });
  });
  return out;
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
