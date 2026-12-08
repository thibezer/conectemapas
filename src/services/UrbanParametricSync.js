/* ==========================================================================
   ConecteMapas - UrbanParametricSync (Experimental)
   Elementos urbanos paramétricos (estilo Revit): cada rua, faixa de pedestres,
   quadra (com lotes), placa e vegetação é um GRUPO com uma feição MESTRE e membros derivados.
   Este serviço regera os membros quando os parâmetros ou a geometria do mestre
   mudam, preservando ids, estilo e bloqueio dos membros já existentes, e aplica o
   resultado (mapa, tabela, persistência, colaboração) em UM passo de histórico.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { UrbanGenerator, VEGETATION_CATALOG, GRUPO_PROPS, readGroup } from './UrbanGenerator.js';
import { FeatureGeometryUtils } from './MapEngine/FeatureGeometryUtils.js';

/** Tipos cuja seleção de um membro seleciona o grupo inteiro (rua e faixa). */
const SELECT_WHOLE_GROUP = new Set(['rua', 'faixa']);

const clamp = (v, min, max, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

/** Assinatura curta da geometria (detecta se o mestre realmente mudou de forma). */
function geoSig(feature) {
  const str = JSON.stringify(feature?.coordinates ?? null);
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return `${str.length}:${h}`;
}

/** Aplica `value` em `obj` no caminho "a.b.c" (clonando o objeto). */
function setPath(obj, path, value) {
  const out = JSON.parse(JSON.stringify(obj || {}));
  const keys = String(path).split('.');
  let cur = out;
  for (let i = 0; i < keys.length - 1; i++) {
    if (typeof cur[keys[i]] !== 'object' || cur[keys[i]] === null) cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
  return out;
}

/** Limita os parâmetros a faixas válidas para a geração nunca receber lixo. */
function sanitize(tipo, p) {
  const q = { ...p };
  if (tipo === 'rua') {
    q.streetName = String(q.streetName ?? '').trim() || 'Rua Projetada';
    q.roadWidth = clamp(q.roadWidth, 2, 60, 9);
    q.sidewalkWidth = clamp(q.sidewalkWidth, 0, 15, 2.5);
    q.includeCenterline = q.includeCenterline !== false;
  } else if (tipo === 'faixa') {
    q.crosswalkDepth = clamp(q.crosswalkDepth, 1.2, 10, 3);
  } else if (tipo === 'placa') {
    q.rotation = clamp(q.rotation, 0, 360, 0);
    q.detail = String(q.detail ?? '');
  } else if (tipo === 'vegetacao') {
    q.plantType = VEGETATION_CATALOG[q.plantType] ? q.plantType : 'arvore_copa';
    q.size = clamp(q.size, 12, 80, VEGETATION_CATALOG[q.plantType].size);
  } else if (tipo === 'quadra') {
    q.quadra = String(q.quadra ?? '').trim() || 'Q-01';
    if (q.subdivisao) {
      const s = { ...q.subdivisao };
      s.lotMode = ['frontage', 'count', 'area'].includes(s.lotMode) ? s.lotMode : 'frontage';
      s.frontageMeters = clamp(s.frontageMeters, 2, 500, 12);
      s.lotCount = Math.round(clamp(s.lotCount, 1, 1000, 8));
      s.targetAreaM2 = clamp(s.targetAreaM2, 20, 1e6, 300);
      s.doubleFront = s.doubleFront !== false;
      s.orientationMode = s.orientationMode === 'manual' ? 'manual' : 'auto';
      s.customAngle = clamp(s.customAngle, -180, 180, 0);
      s.startNumber = Math.round(clamp(s.startNumber, 1, 100000, 1));
      s.prefix = String(s.prefix ?? 'Lote').trim() || 'Lote';
      q.subdivisao = s;
    }
  }
  return q;
}

export class UrbanParametricSync {
  static isRegenerating(app) {
    return !!app?._urbanRegenerating;
  }

  static members(features, groupId) {
    return (features || []).filter(f => f?.properties?.[GRUPO_PROPS.id] === groupId);
  }

  static findMaster(features, groupId) {
    return this.members(features, groupId).find(f => readGroup(f)?.papel === 'mestre') || null;
  }

  /** Une um patch {"caminho.a.b": valor} aos parâmetros atuais e sanitiza. */
  static mergeParams(tipo, params, patch = {}) {
    let merged = JSON.parse(JSON.stringify(params || {}));
    for (const [path, value] of Object.entries(patch || {})) merged = setPath(merged, path, value);
    return sanitize(tipo, merged);
  }

  /** Gera os elementos do grupo a partir do mestre e dos parâmetros. */
  static generate(app, master, tipo, groupId, params) {
    const L = (key) => UrbanGenerator.resolveLayerId(app.layers, key);
    switch (tipo) {
      case 'rua':
        return UrbanGenerator.generateStreetFromAxis(master.coordinates, {
          ...params, groupId, streetsLayerId: L('streets'), signageLayerId: L('signage')
        });
      case 'faixa':
        return UrbanGenerator.createCrosswalk(master.coordinates, { ...params, groupId, layerId: master.layerId || L('signage') });
      case 'quadra': {
        const s = params.subdivisao;
        if (!s) return [];
        return UrbanGenerator.subdivideBlockToLots(master, {
          mode: s.lotMode,
          frontageMeters: s.frontageMeters,
          lotCount: s.lotCount,
          targetAreaM2: s.targetAreaM2,
          doubleFront: s.doubleFront,
          orientation: s.orientationMode === 'manual' ? s.customAngle : 'auto',
          blockCode: params.quadra,
          prefix: s.prefix,
          startNumber: s.startNumber,
          layerId: L('lots'),
          groupId
        });
      }
      case 'placa': {
        const c = master.coordinates;
        const sign = UrbanGenerator.createTrafficSign(Array.isArray(c) ? c : [c?.lat, c?.lng], {
          signType: params.signType, detail: params.detail, rotation: params.rotation,
          layerId: master.layerId, groupId
        });
        return sign ? [sign] : [];
      }
      case 'vegetacao': {
        const c = master.coordinates;
        const plant = UrbanGenerator.createVegetation(Array.isArray(c) ? c : [c?.lat, c?.lng], {
          plantType: params.plantType, size: params.size, layerId: master.layerId, groupId
        });
        return plant ? [plant] : [];
      }
      default:
        return [];
    }
  }

  /**
   * Atualiza o mestre NO LUGAR (mesma referência que editores/seleção seguram).
   * Nome, estilo, cor e camada escolhidos pelo usuário são preservados; só são
   * regerados quando o parâmetro que os define (tipo de placa, eixo) mudou.
   */
  static _mergeMaster(master, tipo, genMaster, params, oldParams = {}) {
    const keepProps = { ...(master.properties || {}) };
    const autoOld = keepProps.nome_auto
      ?? (tipo === 'rua' ? `Eixo · ${keepProps.nome_via}` : undefined);
    const renamed = autoOld !== undefined && master.name !== autoOld;
    if (tipo === 'rua' && genMaster) {
      if (!renamed) master.name = genMaster.name;
      if (oldParams.includeCenterline !== params.includeCenterline) {
        Object.assign(master, {
          layerId: genMaster.layerId, category: genMaster.category,
          color: genMaster.color, style: genMaster.style
        });
      }
      master.properties = { ...keepProps, ...genMaster.properties, nome_auto: genMaster.name };
    } else if (tipo === 'placa' && genMaster) {
      if (!renamed) master.name = genMaster.name;
      if (oldParams.signType !== params.signType) {
        Object.assign(master, { color: genMaster.color, style: genMaster.style, category: genMaster.category });
      } else if (oldParams.rotation !== params.rotation && master.style) {
        master.style = { ...master.style, markerRotation: genMaster.style.markerRotation };
      }
      master.properties = { ...keepProps, ...genMaster.properties, nome_auto: genMaster.name };
    } else if (tipo === 'vegetacao' && genMaster) {
      if (!renamed) master.name = genMaster.name;
      if (oldParams.plantType !== params.plantType) {
        Object.assign(master, { color: genMaster.color, style: genMaster.style, category: genMaster.category });
      } else if (oldParams.size !== params.size && master.style) {
        master.style = { ...master.style, markerSize: genMaster.style.markerSize };
      }
      master.properties = { ...keepProps, ...genMaster.properties, nome_auto: genMaster.name };
    } else if (tipo === 'quadra') {
      const oldCode = keepProps.quadra;
      if (params.quadra !== oldCode && /^Quadra\b/.test(master.name || '')) master.name = `Quadra ${params.quadra}`;
      master.properties = { ...keepProps, quadra: params.quadra };
    } else if (tipo === 'faixa' && genMaster) {
      master.properties = { ...keepProps, ...genMaster.properties };
    }
    master.properties[GRUPO_PROPS.params] = JSON.stringify(params);
    const metrics = FeatureGeometryUtils.computeMetricProperties(master);
    if (Object.keys(metrics).length > 0) master.properties = { ...master.properties, ...metrics };
    master.properties.grupo_geo = geoSig(master);
    return master;
  }

  /**
   * Casa os membros existentes com os gerados (mesmo papel, mesma ordem) para manter
   * id, estilo, camada e bloqueio; sobras geradas são criadas, sobras antigas removidas.
   */
  static reconcile(existing, generated) {
    const byPapel = (list) => {
      const m = new Map();
      for (const f of list) {
        const papel = readGroup(f)?.papel || 'membro';
        if (!m.has(papel)) m.set(papel, []);
        m.get(papel).push(f);
      }
      return m;
    };
    const exMap = byPapel(existing);
    const genMap = byPapel(generated);
    const updated = [];
    const created = [];
    const removedIds = [];

    for (const [papel, gens] of genMap) {
      const exs = exMap.get(papel) || [];
      gens.forEach((gen, i) => {
        const ex = exs[i];
        gen.properties = { ...gen.properties, nome_auto: gen.name };
        if (!ex) { created.push(gen); return; }
        // Nome editado à mão (difere do último nome gerado) e demais atributos do usuário são mantidos
        const userRenamed = ex.properties?.nome_auto !== undefined && ex.name !== ex.properties.nome_auto;
        updated.push({
          ...gen,
          name: userRenamed ? ex.name : gen.name,
          properties: { ...(ex.properties || {}), ...gen.properties },
          id: ex.id,
          layerId: ex.layerId || gen.layerId,
          style: ex.style || gen.style,
          color: ex.color || gen.color,
          locked: ex.locked,
          createdAt: ex.createdAt || gen.createdAt
        });
      });
    }
    for (const [papel, exs] of exMap) {
      const keep = (genMap.get(papel) || []).length;
      exs.slice(keep).forEach(f => { if (f.locked !== true) removedIds.push(f.id); });
    }
    return { updated, created, removedIds };
  }

  /**
   * Regera um grupo a partir do mestre.
   * @param {string} masterId
   * @param {Object} patch {"caminho": valor} aplicado aos parâmetros antes de regerar
   * @param {{history?: boolean, label?: string, force?: boolean, silent?: boolean}} [opts]
   * @returns {{created:number, updated:number, removed:number, members:number}|null}
   */
  static regenerate(app, masterId, patch = {}, opts = {}) {
    const { history = true, label = 'Editar parâmetros urbanos', force = false } = opts;
    const master = (app.features || []).find(f => f.id === masterId);
    const info = readGroup(master);
    if (!master || !info || info.papel !== 'mestre') return null;
    if (master.locked === true && !force) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: 'Elemento Bloqueado',
        mensagem: `"${master.name}" está bloqueado. Desbloqueie no inspetor para alterar os parâmetros.`,
        duracao: 3500
      });
      return null;
    }

    const params = this.mergeParams(info.tipo, info.params || {}, patch);
    if (history && typeof app.pushHistory === 'function') app.pushHistory(label);

    app._urbanRegenerating = true;
    try {
      const generated = this.generate(app, master, info.tipo, info.groupId, params);
      const genMaster = generated.find(f => readGroup(f)?.papel === 'mestre') || null;
      const genMembers = generated.filter(f => f !== genMaster);
      const existing = this.members(app.features, info.groupId).filter(f => f.id !== master.id);

      this._mergeMaster(master, info.tipo, genMaster, params, info.params || {});
      const diff = this.reconcile(existing, genMembers);
      this.apply(app, { updated: [master, ...diff.updated], created: diff.created, removedIds: diff.removedIds });
      return {
        created: diff.created.length,
        updated: diff.updated.length,
        removed: diff.removedIds.length,
        members: diff.updated.length + diff.created.length
      };
    } finally {
      app._urbanRegenerating = false;
    }
  }

  /** Aplica o resultado de uma regeração: memória, mapa, tabela, persistência e colaboração. */
  static apply(app, { updated = [], created = [], removedIds = [] }) {
    const byId = new Map(updated.map(f => [f.id, f]));
    const removed = new Set(removedIds);
    app.features = app.features
      .filter(f => !removed.has(f.id))
      .map(f => byId.get(f.id) || f);
    for (const f of created) app.features.push(f);

    for (const id of removedIds) app.mapEngine?.removeFeature?.(id);
    for (const f of [...updated, ...created]) app.mapEngine?.updateFeature?.(f, app.layers);

    const toSave = [...updated, ...created];
    if (toSave.length > 0) app.saveFeaturesBulk?.(toSave);
    if (removedIds.length > 0) app.removeFeaturesBulk?.(removedIds);

    if (app.collabHub) {
      updated.forEach(f => app.collabHub.notifyFeatureUpdated?.(f));
      created.forEach(f => app.collabHub.notifyFeatureCreated?.(f));
      removedIds.forEach(id => app.collabHub.notifyFeatureDeleted?.(id));
    }
    app.attributeTable?.updateData?.(app.features, app.layers);
    app.layerPanel?.updateLayers?.(app.getLayersWithCounts?.() ?? app.layers, app.features);
    app.updateHUD?.();
  }

  /**
   * Gancho de updateFeature: o mestre foi editado (vértices movidos, código alterado) → regera os membros.
   * A placa não regera (é o próprio mestre; o inspetor já grava o que foi mudado).
   */
  static onFeatureUpdated(app, feature) {
    if (this.isRegenerating(app)) return;
    const info = readGroup(feature);
    if (!info || info.papel !== 'mestre' || info.tipo === 'placa' || info.tipo === 'vegetacao') return;
    const patch = {};
    const code = feature.properties?.quadra;
    if (info.tipo === 'quadra' && code && code !== info.params?.quadra) patch.quadra = code;
    // Só regera se a forma ou o código mudou (renomear, recolorir ou bloquear não mexe nos membros)
    if (!patch.quadra && feature.properties?.grupo_geo === geoSig(feature)) return;
    this.regenerate(app, feature.id, patch, { history: false });
  }

  /** Ao excluir um mestre, leva junto os membros derivados (pista, calçadas, barras, lotes). */
  static expandDeletion(features, ids) {
    const want = new Set(ids);
    const groupIds = new Set();
    for (const f of features || []) {
      if (!want.has(f.id)) continue;
      const info = readGroup(f);
      if (info && info.papel === 'mestre') groupIds.add(info.groupId);
    }
    if (groupIds.size === 0) return ids;
    for (const f of features) {
      if (groupIds.has(f.properties?.[GRUPO_PROPS.id]) && f.locked !== true) want.add(f.id);
    }
    return [...want];
  }

  /**
   * Seleção: clicar numa parte de rua/faixa seleciona o grupo todo (só ao ENTRAR no grupo,
   * para ainda ser possível tirar uma parte com Shift).
   * @returns {string[]|null} ids a selecionar, ou null se nada a expandir
   */
  static expandSelection(app, selected) {
    const prev = app._urbanSelGroups || new Set();
    const current = new Set();
    const extra = [];
    const have = new Set(selected.map(f => f.id));
    for (const f of selected) {
      const info = readGroup(f);
      if (!info) continue;
      current.add(info.groupId);
      if (!SELECT_WHOLE_GROUP.has(info.tipo) || prev.has(info.groupId)) continue;
      for (const m of this.members(app.features, info.groupId)) {
        if (!have.has(m.id)) { have.add(m.id); extra.push(m.id); }
      }
    }
    app._urbanSelGroups = current;
    return extra.length > 0 ? [...selected.map(f => f.id), ...extra] : null;
  }

  /** Informações do grupo da seleção atual para a aba Propriedades do painel. */
  static selectionInfo(app, selected = []) {
    for (const f of selected) {
      const info = readGroup(f);
      if (!info) continue;
      const master = this.findMaster(app.features, info.groupId);
      const mInfo = readGroup(master);
      if (!master || !mInfo) continue;
      return {
        groupId: info.groupId,
        tipo: info.tipo,
        masterId: master.id,
        masterName: master.name,
        locked: master.locked === true,
        selectedPapel: info.papel,
        selectedName: f.name,
        memberCount: this.members(app.features, info.groupId).length,
        params: sanitize(info.tipo, mInfo.params || {})
      };
    }
    return null;
  }
}
