/* ==========================================================================
   ConecteMapas - LayerOrder
   Responsabilidade Única: Calcular a ordem visual real (em profundidade / DFS)
   das camadas a partir da hierarquia `parentId`, espelhando a árvore exibida
   no painel <ui-camadas> para cálculo de empilhamento (zIndex) no mapa e prancha.
   ========================================================================== */

/**
 * Percorre `layers` em profundidade (pai seguido de seus filhos na ordem em que
 * aparecem no array), protegendo contra ciclos de `parentId` e pais ausentes.
 * Camadas sem hierarquia mantêm exatamente a ordem original do array.
 * @param {Array<Object>} layers
 * @returns {Array<Object>}
 */
export function flattenLayersVisualOrder(layers = []) {
  if (!Array.isArray(layers) || layers.length === 0) return [];

  const valid = layers.filter(l => l && typeof l === 'object' && l.id);
  const byId = new Map();
  const indexById = new Map();
  valid.forEach((l, idx) => {
    byId.set(l.id, l);
    indexById.set(l.id, idx);
  });

  // Detecta ciclos de parentId: quebra no nó de menor índice do ciclo (mesmo critério do <ui-camadas>)
  const cycleBreaks = new Set();
  const visitedCheck = new Set();
  for (const layer of valid) {
    if (visitedCheck.has(layer.id)) continue;
    const path = [];
    const pathIdx = new Map();
    let cur = layer;
    while (cur && cur.parentId && byId.has(cur.parentId) && cur.parentId !== cur.id) {
      if (pathIdx.has(cur.id)) {
        const loop = path.slice(pathIdx.get(cur.id));
        let rootId = loop[0];
        for (const id of loop) {
          if ((indexById.get(id) ?? Infinity) < (indexById.get(rootId) ?? Infinity)) {
            rootId = id;
          }
        }
        cycleBreaks.add(rootId);
        break;
      }
      if (visitedCheck.has(cur.id)) break;
      pathIdx.set(cur.id, path.length);
      path.push(cur.id);
      cur = byId.get(cur.parentId);
    }
    for (const id of path) visitedCheck.add(id);
  }

  const childrenByParent = new Map();
  const roots = [];
  for (const layer of valid) {
    const hasValidParent = !cycleBreaks.has(layer.id)
      && layer.parentId
      && layer.parentId !== layer.id
      && byId.has(layer.parentId);
    if (hasValidParent) {
      let list = childrenByParent.get(layer.parentId);
      if (!list) {
        list = [];
        childrenByParent.set(layer.parentId, list);
      }
      list.push(layer);
    } else {
      roots.push(layer);
    }
  }

  const ordered = [];
  const emitted = new Set();
  const visit = (layer) => {
    if (!layer || emitted.has(layer.id)) return;
    emitted.add(layer.id);
    ordered.push(layer);
    const children = childrenByParent.get(layer.id);
    if (children) {
      for (const child of children) visit(child);
    }
  };

  for (const root of roots) visit(root);
  return ordered;
}

/**
 * Mapa `layerId -> índice visual` (0 = topo do painel / mais à frente no mapa).
 * @param {Array<Object>} layers
 * @returns {Map<string, number>}
 */
export function buildLayerVisualOrderMap(layers = []) {
  const ordered = flattenLayersVisualOrder(layers);
  return new Map(ordered.map((l, idx) => [l.id, idx]));
}
