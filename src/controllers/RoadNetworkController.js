/* ==========================================================================
   ConecteMapas - RoadNetworkController (Experimental)
   Decide quando refazer a rede viária (ruas unidas, cruzamentos e esquinas) e grava
   o resultado como feições comuns marcadas com `rede_viaria`. A rede é derivada:
   mudou uma rua (eixo, largura), apagou ou criou outra, ela é refeita sozinha.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import {
  NETWORK_PROP, buildNetwork, isNetworkFeature, nearestCorner, networkSignature, readNetworkConfig, sanitizeConfig,
  streetMasters, withCornerAdjust
} from '../services/UrbanRoadNetwork.js';
import { UrbanGenerator, readGroup } from '../services/UrbanGenerator.js';
import { stripGroupMarks } from '../services/UrbanBlocks.js';
import { UrbanParametricSync } from '../services/UrbanParametricSync.js';
import { ShortcutsController } from './ShortcutsController.js';

/** Versão atual do bloco 'rua' (eixo com setas, rótulo, parâmetros do tracejado e rede viária). */
const STREET_BLOCK_VERSION = 6;

const sameFeature = (a, b) => JSON.stringify([a.coordinates, a.name, a.layerId, a.style, a.properties, a.color, a.category])
  === JSON.stringify([b.coordinates, b.name, b.layerId, b.style, b.properties, b.color, b.category]);

export class RoadNetworkController {
  /** Agenda um refazer (vários eventos de bloco na mesma rodada viram uma conta só). */
  static schedule(app) {
    if (!app || app._roadNetTimer) return;
    app._roadNetTimer = setTimeout(() => {
      app._roadNetTimer = null;
      this.rebuild(app);
    }, 0);
  }

  /** Alguma das feições é eixo de rua? (para os ganchos de exclusão e de bloco) */
  static touchesStreets(features) {
    return (features || []).some((f) => readGroup(f)?.tipo === 'rua');
  }

  static isReadOnly() {
    return typeof document !== 'undefined' && !!document.body?.classList?.contains('cm-readonly');
  }

  static config(app) {
    return readNetworkConfig(app.features);
  }

  /**
   * Ruas antigas (bloco v1) ainda têm pista e calçada próprias: pede ao kit para regerar (ele as tira,
   * agora são auxiliares). Cada regeração volta por `persistBlock`, que agenda a rede de novo.
   * @returns {boolean} true se pediu migração
   */
  static _migrateLegacyStreets(app) {
    const legacy = new Set();
    for (const f of app.features || []) {
      const g = readGroup(f);
      if (g?.tipo !== 'rua') continue;
      if (g.papel !== 'mestre') { legacy.add(g.groupId); continue; }
      const ver = Number(f.properties?.grupo_versao) || 0;
      if (ver < STREET_BLOCK_VERSION || f.style?.directionArrows !== true || !f.style?.labelField) {
        legacy.add(g.groupId);
      }
    }
    if (legacy.size === 0) return false;
    let asked = false;
    for (const groupId of legacy) {
      const master = UrbanParametricSync.findMaster(app.features, groupId);
      if (!master) continue;
      const ver = Number(master.properties?.grupo_versao) || 0;
      if (ver >= STREET_BLOCK_VERSION && master.style?.directionArrows === true && master.style?.labelField) continue;
      const r = app.mapEngine?.editBlock?.(groupId, { params: {} });
      if (r?.ok) asked = true;
    }
    return asked;
  }

  /**
   * Refaz a rede se o que a gera mudou (ou sempre, com `force`). Grava em lote, sem passo de histórico próprio:
   * quem mudou a rua já abriu o passo.
   * @param {{force?:boolean, config?:Object}} [opts]
   * @returns {{ok:boolean, changed:boolean, reason?:string}}
   */
  static rebuild(app, { force = false, config = null } = {}) {
    try {
      if (!app || this.isReadOnly()) return { ok: false, changed: false, reason: 'somente leitura' };
      if (this._migrateLegacyStreets(app)) return { ok: true, changed: false };
      const masters = streetMasters(app.features);
      const existing = (app.features || []).filter(isNetworkFeature);
      const cfg = sanitizeConfig(config || this.config(app));
      if (masters.length === 0) {
        app._roadNetwork = null;
        if (existing.length === 0) return { ok: true, changed: false };
        UrbanParametricSync.apply(app, { removedIds: existing.map((f) => f.id) });
        return { ok: true, changed: true };
      }
      const sig = networkSignature(masters, cfg);
      if (!force && existing.length > 0 && existing.every((f) => f.properties?.rede_sig === sig)) {
        return { ok: true, changed: false };
      }
      const layerId = UrbanGenerator.resolveLayerId(app.layers, 'streets');
      const result = buildNetwork(app.features, cfg, { layerId, signageLayerId: UrbanGenerator.resolveLayerId(app.layers, 'signage') });
      if (!result.ok) {
        console.warn('[RoadNetwork] rede não montada:', result.reason);
        return { ok: false, changed: false, reason: result.reason };
      }
      app._roadNetwork = { sig: result.sig, corners: result.corners, nodes: result.nodes };
      this._commit(app, existing, result.features);
      return { ok: true, changed: true };
    } catch (err) {
      console.warn('[RoadNetwork] falha ao refazer a rede:', err);
      return { ok: false, changed: false, reason: String(err?.message || err) };
    }
  }

  /** Grava a diferença: mesma id = atualiza; nova = cria; sobrou = remove. Mantém o que o usuário mudou de estilo e nome. */
  static _commit(app, existing, next) {
    const prevById = new Map(existing.map((f) => [f.id, f]));
    const nextIds = new Set(next.map((f) => f.id));
    const created = [];
    const updated = [];
    for (const feat of next) {
      const prev = prevById.get(feat.id);
      if (!prev) {
        created.push({ ...feat, createdAt: new Date().toISOString() });
        continue;
      }
      const props = { ...prev.properties, ...feat.properties };
      if (!feat.properties?.grupo_id) {
        delete props.grupo_id;
        delete props.grupo_tipo;
        delete props.grupo_papel;
      }
      const merged = {
        ...prev,
        coordinates: feat.coordinates,
        layerId: prev.layerId || feat.layerId,
        ...(feat.properties?.[NETWORK_PROP] === 'eixo' ? { style: feat.style } : {}),
        properties: props
      };
      if (!sameFeature(prev, merged)) updated.push(merged);
    }
    const removedIds = existing.filter((f) => !nextIds.has(f.id)).map((f) => f.id);
    if (created.length || updated.length || removedIds.length) {
      UrbanParametricSync.apply(app, { created, updated, removedIds });
    }
  }

  /** Esquinas atuais (calcula se o cache estiver velho). */
  static corners(app) {
    const masters = streetMasters(app.features);
    if (masters.length === 0) return [];
    const cfg = this.config(app);
    const sig = networkSignature(masters, cfg);
    if (app._roadNetwork?.sig !== sig) {
      const r = buildNetwork(app.features, cfg, { layerId: UrbanGenerator.resolveLayerId(app.layers, 'streets') });
      if (!r.ok) return [];
      app._roadNetwork = { sig: r.sig, corners: r.corners, nodes: r.nodes };
    }
    return app._roadNetwork.corners;
  }

  /** Troca a configuração geral (raios padrão): um passo de histórico. */
  static setConfig(app, patch, label = 'Rede viária: esquinas') {
    if (this.isReadOnly()) return;
    if (streetMasters(app.features).length === 0) {
      UIToast.notificar({ tipo: 'informativo', titulo: 'Rede viária', mensagem: 'Trace uma rua primeiro: a rede é feita a partir dos eixos.', duracao: 3500 });
      return;
    }
    ShortcutsController.pushHistory(app, label);
    this.rebuild(app, { force: true, config: { ...this.config(app), ...patch } });
  }

  /**
   * Ajusta a esquina mais próxima do clique (até 15 m): raio e forma. `raio` null volta ao padrão.
   * Com `papel` ('pista' = meio-fio, 'calcada' = alinhamento), só as esquinas desse papel contam.
   * @returns {boolean} true se achou uma esquina
   */
  static adjustCornerAt(app, latlng, { raio, canto, papel } = {}) {
    if (this.isReadOnly()) return false;
    const all = this.corners(app);
    const corner = nearestCorner(papel ? all.filter((c) => c.papel === papel) : all, latlng, 15);
    if (!corner) {
      const where = papel === 'calcada' ? 'do alinhamento' : papel === 'pista' ? 'do meio-fio' : 'da rede viária';
      UIToast.notificar({ tipo: 'alerta', titulo: 'Ajustar esquina', mensagem: `Clique perto de uma esquina ${where} (até 15 m).`, duracao: 3500 });
      return false;
    }
    ShortcutsController.pushHistory(app, 'Ajustar esquina');
    const cfg = withCornerAdjust(this.config(app), corner, { raio, canto });
    this.rebuild(app, { force: true, config: cfg });
    const what = corner.papel === 'pista' ? 'Meio-fio' : 'Alinhamento';
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Ajustar esquina',
      mensagem: raio == null ? `${what}: esquina voltou ao padrão.` : `${what}: esquina com ${Number(raio).toFixed(1)} m (${canto || 'arco'}).`,
      duracao: 3000
    });
    return true;
  }

  /** Tira todos os ajustes por esquina. */
  static clearAdjustments(app) {
    if (this.config(app).ajustes.length === 0) return;
    this.setConfig(app, { ajustes: [] }, 'Rede viária: limpar ajustes');
  }

  /**
   * Congela: a rede e as ruas viram desenho livre (o eixo vira linha comum, a pista e o passeio,
   * polígonos comuns). Nada mais é refeito sozinho. Desfazer (Ctrl+Z) volta ao paramétrico.
   */
  static freeze(app) {
    if (this.isReadOnly()) return;
    const masters = streetMasters(app.features);
    const net = (app.features || []).filter(isNetworkFeature);
    if (masters.length === 0 && net.length === 0) return;
    ShortcutsController.pushHistory(app, 'Congelar rede viária');
    const stamp = Date.now().toString(36);
    // ids novos: não colidem com uma rede refeita no futuro nem com o mestre que sai do kit
    const freeNet = net.map((f) => {
      const props = { ...f.properties };
      delete props[NETWORK_PROP];
      delete props.rede_sig;
      delete props.rede_config;
      return { ...f, id: `${f.id}_livre_${stamp}`, properties: props, name: String(f.name || '').replace(' · rede viária', '') };
    });
    const freeAxes = masters.map((m, i) => stripGroupMarks({ ...JSON.parse(JSON.stringify(m)), id: `eixo_livre_${stamp}_${i + 1}` }));
    UrbanParametricSync.apply(app, { created: [...freeNet, ...freeAxes], removedIds: [...net, ...masters].map((f) => f.id) });
    app._roadNetwork = null;
    UIToast.notificar({ tipo: 'sucesso', titulo: 'Rede viária congelada', mensagem: 'Ruas, pista e passeio agora são desenho livre. Ctrl+Z desfaz.', duracao: 4000 });
  }
}
