/* ==========================================================================
   ConecteMapas - UrbanBlockDetector (Experimental)
   Motor puro (sem DOM) que acha as QUADRAS delimitadas pelas ruas:
   1. projeta os eixos em metros (plano tangente local, GRS80);
   2. cola pontas de rua a menos de `snapTolerance` na rua vizinha (T e cruzamentos);
   3. divide os eixos nos cruzamentos e monta o grafo planar;
   4. poda becos sem saída e extrai as faces fechadas (percurso de meias-arestas);
   5. recua cada face pela meia-largura (pista + calçadas) de CADA rua que a limita,
      com junção em mitra, descartando recuos que colapsam ou se autointersectam.
   Limitação conhecida: faces com "ilhas" (ruas isoladas dentro de uma quadra) não
   geram furos; a face externa da rede nunca vira quadra.
   ========================================================================== */

import { Geodesy } from './Geodesy.js';

const EPS = 1e-9;

function createFrame(points) {
  let lat = 0;
  let lng = 0;
  for (const p of points) { lat += p[0]; lng += p[1]; }
  const n = points.length || 1;
  const refLat = lat / n;
  const refLng = lng / n;
  const perDeg = Geodesy.metersPerDegree(refLat);
  const lngScale = Math.max(perDeg.lng, 1);
  return {
    toXY: ([la, ln]) => [(ln - refLng) * lngScale, (la - refLat) * perDeg.lat],
    toLatLng: ([x, y]) => [refLat + y / perDeg.lat, refLng + x / lngScale]
  };
}

/** Ponto mais próximo de p no segmento ab. Retorna { q, t, d }. */
function closestOnSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const q = [a[0] + t * dx, a[1] + t * dy];
  return { q, t, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

/** Interseção própria (ambos os parâmetros estritamente dentro) de dois segmentos. */
function properIntersection(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]];
  const s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < EPS) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  const m = 1e-7;
  if (t <= m || t >= 1 - m || u <= m || u >= 1 - m) return null;
  return { t, u, pt: [a[0] + t * r[0], a[1] + t * r[1]] };
}

function lineIntersection(p1, d1, p2, d2) {
  const det = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(det) < 1e-9) return null;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const t = (dx * d2[1] - dy * d2[0]) / det;
  return [p1[0] + t * d1[0], p1[1] + t * d1[1]];
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** true se algum par de arestas não adjacentes do anel se cruza. */
function isSelfIntersecting(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (properIntersection(a, b, c, d)) return true;
    }
  }
  return false;
}

/**
 * Recua um polígono CCW: cada aresta i anda `hw[i]` para dentro. Arestas que invertem
 * (face estreita demais para aquela rua) são removidas e o recuo é refeito.
 * @returns {Array<[number, number]>|null}
 */
function insetPolygon(verts, hws) {
  let lines = verts.map((v, i) => {
    const w = verts[(i + 1) % verts.length];
    const len = Math.hypot(w[0] - v[0], w[1] - v[1]);
    const d = [(w[0] - v[0]) / len, (w[1] - v[1]) / len];
    return { p: v, d, n: [-d[1], d[0]], hw: hws[i] };
  }).filter(l => Number.isFinite(l.d[0]));

  for (let guard = 0; guard < verts.length + 2 && lines.length >= 3; guard++) {
    const n = lines.length;
    const S = new Array(n);
    const E = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = lines[(i + n - 1) % n];
      const cur = lines[i];
      const corner = cur.p;
      const a = [corner[0] + prev.n[0] * prev.hw, corner[1] + prev.n[1] * prev.hw];
      const b = [corner[0] + cur.n[0] * cur.hw, corner[1] + cur.n[1] * cur.hw];
      const x = lineIntersection(a, prev.d, b, cur.d);
      const limit = 3 * Math.max(prev.hw, cur.hw) + 1;
      if (x && Math.hypot(x[0] - corner[0], x[1] - corner[1]) <= limit) {
        S[i] = x;
        E[(i + n - 1) % n] = x;
      } else {
        // Ângulo agudo/colinear: chanfro (dois pontos) em vez de mitra
        S[i] = b;
        E[(i + n - 1) % n] = a;
      }
    }
    let bad = -1;
    for (let i = 0; i < n; i++) {
      const dot = (E[i][0] - S[i][0]) * lines[i].d[0] + (E[i][1] - S[i][1]) * lines[i].d[1];
      if (dot < -1e-6) { bad = i; break; }
    }
    if (bad >= 0) { lines = lines.filter((_, i) => i !== bad); continue; }

    const ring = [];
    for (let i = 0; i < n; i++) {
      for (const pt of [S[i], E[i]]) {
        const last = ring[ring.length - 1];
        if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 1e-6) ring.push(pt);
      }
    }
    if (ring.length > 1 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) <= 1e-6) ring.pop();
    return ring.length >= 3 ? ring : null;
  }
  return null;
}

/**
 * @param {Array<{id:string, coords:Array<[number,number]>, halfWidth:number}>} streets eixos [lat,lng] e meia-largura total (m)
 * @param {{snapTolerance?:number, minAreaM2?:number}} [opts]
 * @returns {Array<{ring:Array<[number,number]>, areaM2:number}>} quadras [lat,lng] (anel aberto, sentido anti-horário)
 */
export function detectBlocks(streets, { snapTolerance = 4, minAreaM2 = 80 } = {}) {
  const valid = (streets || []).filter(s => Array.isArray(s.coords) && s.coords.length >= 2 && s.halfWidth > 0);
  if (valid.length < 3) return [];
  const allPts = valid.flatMap(s => s.coords);
  const frame = createFrame(allPts);
  const lines = valid.map(s => ({ hw: s.halfWidth, pts: s.coords.map(c => frame.toXY(c)) }));

  // 1. Cola as pontas de cada rua na rua mais próxima (dentro da tolerância)
  const snapSplits = []; // { li, si, pt }
  lines.forEach((L, li) => {
    for (const e of [0, L.pts.length - 1]) {
      const P = L.pts[e];
      let best = null;
      lines.forEach((M, mj) => {
        if (mj === li) return;
        for (let si = 0; si < M.pts.length - 1; si++) {
          const c = closestOnSegment(P, M.pts[si], M.pts[si + 1]);
          if (c.d <= snapTolerance && (!best || c.d < best.d)) best = { ...c, mj, si };
        }
      });
      if (best) {
        L.pts[e] = best.q;
        snapSplits.push({ li: best.mj, si: best.si, pt: best.q });
      }
    }
  });

  // 2. Segmentos e pontos de quebra (pontas coladas + cruzamentos próprios)
  const segs = [];
  const segIndex = new Map();
  lines.forEach((L, li) => {
    for (let si = 0; si < L.pts.length - 1; si++) {
      segIndex.set(`${li}:${si}`, segs.length);
      segs.push({ li, a: L.pts[si], b: L.pts[si + 1], hw: L.hw, cuts: [] });
    }
  });
  for (const sp of snapSplits) {
    const sg = segs[segIndex.get(`${sp.li}:${sp.si}`)];
    if (sg) sg.cuts.push({ pt: sp.pt });
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const A = segs[i];
      const B = segs[j];
      if (A.li === B.li && Math.abs(i - j) === 1) continue;
      const hit = properIntersection(A.a, A.b, B.a, B.b);
      if (hit) {
        A.cuts.push({ pt: hit.pt });
        B.cuts.push({ pt: hit.pt });
      }
    }
  }

  // 3. Grafo: nós por coordenada (1 mm) e arestas entre quebras consecutivas
  const nodes = new Map();
  const keyOf = (p) => `${Math.round(p[0] * 1000)}_${Math.round(p[1] * 1000)}`;
  const nodeFor = (p) => {
    const k = keyOf(p);
    if (!nodes.has(k)) nodes.set(k, { key: k, pt: p, adj: new Map() });
    return nodes.get(k);
  };
  for (const sg of segs) {
    const dx = sg.b[0] - sg.a[0];
    const dy = sg.b[1] - sg.a[1];
    const len2 = dx * dx + dy * dy || 1;
    const chain = [{ t: 0, pt: sg.a }, ...sg.cuts.map(c => ({
      t: ((c.pt[0] - sg.a[0]) * dx + (c.pt[1] - sg.a[1]) * dy) / len2, pt: c.pt
    })), { t: 1, pt: sg.b }].sort((x, y) => x.t - y.t);
    for (let k = 0; k < chain.length - 1; k++) {
      const u = nodeFor(chain[k].pt);
      const v = nodeFor(chain[k + 1].pt);
      if (u === v) continue;
      const prevHw = u.adj.get(v.key)?.hw || 0;
      const hw = Math.max(prevHw, sg.hw);
      u.adj.set(v.key, { to: v, hw });
      v.adj.set(u.key, { to: u, hw });
    }
  }

  // 4. Poda de becos (grau 1)
  const queue = [...nodes.values()].filter(n => n.adj.size < 2);
  while (queue.length > 0) {
    const n = queue.pop();
    if (!nodes.has(n.key)) continue;
    for (const [, e] of n.adj) {
      e.to.adj.delete(n.key);
      if (e.to.adj.size < 2) queue.push(e.to);
    }
    n.adj.clear();
    nodes.delete(n.key);
  }
  if (nodes.size < 3) return [];

  // 5. Faces por meias-arestas (face à esquerda → faces internas ficam anti-horárias)
  const out = new Map();
  for (const n of nodes.values()) {
    out.set(n.key, [...n.adj.values()]
      .map(e => ({ to: e.to, hw: e.hw, ang: Math.atan2(e.to.pt[1] - n.pt[1], e.to.pt[0] - n.pt[0]) }))
      .sort((a, b) => a.ang - b.ang));
  }
  const visited = new Set();
  const faces = [];
  for (const n of nodes.values()) {
    for (const first of out.get(n.key)) {
      if (visited.has(`${n.key}>${first.to.key}`)) continue;
      const verts = [];
      const hws = [];
      let u = n;
      let e = first;
      let steps = 0;
      let closed = false;
      while (steps++ < 10000) {
        const id = `${u.key}>${e.to.key}`;
        if (visited.has(id)) { closed = id === `${n.key}>${first.to.key}`; break; }
        visited.add(id);
        verts.push(u.pt);
        hws.push(e.hw);
        const v = e.to;
        const around = out.get(v.key);
        const ti = around.findIndex(x => x.to === u);
        e = around[(ti - 1 + around.length) % around.length];
        u = v;
      }
      if (closed && verts.length >= 3 && signedArea(verts) > 0) faces.push({ verts, hws });
    }
  }

  // 6. Recuo pelas meias-larguras e validação
  const blocks = [];
  for (const f of faces) {
    const ring = insetPolygon(f.verts, f.hws);
    if (!ring) continue;
    const area = signedArea(ring);
    if (area < minAreaM2 || isSelfIntersecting(ring)) continue;
    blocks.push({ ring: ring.map(p => frame.toLatLng(p)), areaM2: area });
  }
  return blocks;
}
