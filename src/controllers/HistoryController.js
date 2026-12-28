/* ==========================================================================
   ConecteMapas - HistoryController
   Responsabilidade Única: Histórico de ações do projeto (snapshots incrementais,
   desfazer/refazer, reconciliação colaborativa e sincronização do estado dos
   botões de histórico).
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { StorageService } from '../services/StorageService.js';
import { FeatureVisibility } from '../services/Storage/FeatureVisibility.js';

const isPlainObject = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/** Cópia rasa da feição; objetos simples de 1º nível (style, properties) também são copiados rasamente. */
function shadowOf(feat) {
  const shadow = {};
  for (const key in feat) {
    const value = feat[key];
    shadow[key] = isPlainObject(value) ? { ...value } : value;
  }
  return shadow;
}

/** A feição tem os mesmos campos (por identidade; style/properties campo a campo) da cópia guardada? */
function unchangedSince(feat, shadow) {
  let count = 0;
  for (const key in feat) {
    count++;
    const value = feat[key];
    const saved = shadow[key];
    if (value === saved) continue;
    if (!isPlainObject(value) || !isPlainObject(saved)) return false;
    let inner = 0;
    for (const k in value) {
      if (value[k] !== saved[k]) return false;
      inner++;
    }
    for (const _ in saved) inner--;
    if (inner !== 0) return false;
  }
  for (const _ in shadow) count--;
  return count === 0;
}

export class HistoryController {
  static isDrawing(app) {
    return Boolean(app?.mapEngine?.isDrawing);
  }

  static canUndo(app) {
    return this.isDrawing(app) || Boolean(app?.historyUndo?.length > 0);
  }

  static canRedo(app) {
    return !this.isDrawing(app) && Boolean(app?.historyRedo?.length > 0);
  }

  static pushHistory(app, description = '') {
    if (!app.historyUndo) app.historyUndo = [];
    const count = app.features ? app.features.length : 0;
    const maxSteps = count > 2000 ? 15 : (count > 500 ? 25 : 50);

    try {
      app.historyUndo.push(this.takeSnapshot(app));
      if (app.historyUndo.length > maxSteps) {
        app.historyUndo.splice(0, app.historyUndo.length - maxSteps);
      }
      app.historyRedo = [];
    } catch (e) {
      console.warn('[HistoryController] Falha ao capturar snapshot de histórico:', e);
    }
    app.syncRibbon?.();
  }

  /**
   * Snapshot = um JSON por feição (cópia profunda: várias telas ainda alteram feições no lugar depois do
   * pushHistory, então guardar só referências corromperia o histórico).
   *
   * A feição que não mudou desde o último snapshot reaproveita a MESMA string: cada passo custa um vetor de
   * ponteiros em vez de uma cópia do projeto e só compara os campos com uma cópia rasa guardada ao serializar.
   */
  static takeSnapshot(app) {
    const features = app.features || [];
    const cache = app._historyIntern || (app._historyIntern = new Map());
    const snapshot = new Array(features.length);
    const entries = new Array(features.length);
    for (let i = 0; i < features.length; i++) {
      const feat = features[i];
      const id = feat && feat.id;
      if (id === undefined || id === null) {
        snapshot[i] = JSON.stringify(feat);
        entries[i] = null;
        continue;
      }
      const entry = cache.get(id);
      if (entry && unchangedSince(feat, entry.shadow)) {
        snapshot[i] = entry.json;
        entries[i] = entry;
        continue;
      }
      let json = JSON.stringify(feat);
      if (entry && entry.json === json) json = entry.json; // mesmo conteúdo, objeto novo: reaproveita a string
      const nextEntry = { id, shadow: shadowOf(feat), json };
      cache.set(id, nextEntry);
      snapshot[i] = json;
      entries[i] = nextEntry;
    }
    // Marca em que ponto das mudanças remotas esta foto foi tirada (ver reconcileSnapshot)
    snapshot.seq = app._remoteSeq || 0;
    Object.defineProperty(snapshot, '_entries', { value: entries, enumerable: false });
    // Feições excluídas deixam o cache (os snapshots antigos mantêm as próprias strings)
    if (cache.size > features.length * 2 + 100) {
      const alive = new Set();
      for (let i = 0; i < features.length; i++) if (features[i] && features[i].id != null) alive.add(features[i].id);
      for (const id of cache.keys()) if (!alive.has(id)) cache.delete(id);
    }
    return snapshot;
  }

  /**
   * Converte um snapshot em feições reaproveitando a MESMA referência das feições que não mudaram.
   * Aceita o formato atual (vetor de JSON por feição) e o antigo (um JSON do vetor inteiro).
   */
  static restoreSnapshot(snapshot, current) {
    const byId = new Map();
    for (let i = 0; i < current.length; i++) byId.set(current[i].id, current[i]);

    if (Array.isArray(snapshot)) {
      const entries = snapshot._entries;
      const restored = new Array(snapshot.length);
      for (let i = 0; i < snapshot.length; i++) {
        const raw = snapshot[i];
        const entry = entries ? entries[i] : null;
        if (entry && entry.id !== undefined && entry.id !== null) {
          const old = byId.get(entry.id);
          if (old && entry.shadow && entry.json === raw && unchangedSince(old, entry.shadow)) {
            restored[i] = old;
            continue;
          }
          const parsed = JSON.parse(raw);
          restored[i] = old && JSON.stringify(old) === raw ? old : parsed;
          continue;
        }
        const parsed = JSON.parse(raw);
        const old = byId.get(parsed.id);
        restored[i] = old && JSON.stringify(old) === raw ? old : parsed;
      }
      return restored;
    }

    const restored = JSON.parse(snapshot);
    for (let i = 0; i < restored.length; i++) {
      const old = byId.get(restored[i].id);
      if (old && JSON.stringify(old) === JSON.stringify(restored[i])) restored[i] = old;
    }
    return restored;
  }

  /**
   * Registra que colegas (nuvem ou outra aba) alteraram/criaram/excluíram estas feições agora.
   * Desfazer/Refazer não pode desfazer o que veio de outros operadores depois da foto do histórico.
   */
  static markRemoteTouched(app, ids) {
    if (!app || !ids) return;
    const list = Array.isArray(ids) ? ids : [...ids];
    if (list.length === 0) return;
    const seq = (app._remoteSeq || 0) + 1;
    app._remoteSeq = seq;
    const map = app._remoteSeqById || (app._remoteSeqById = new Map());
    for (const id of list) if (id !== undefined && id !== null) map.set(id, seq);
  }

  /**
   * Converte a foto do histórico em feições, preservando feições que colegas
   * alteraram, criaram ou excluíram depois da foto.
   */
  static reconcileSnapshot(app, snapshot, current) {
    const restored = this.restoreSnapshot(snapshot, current);
    const mark = snapshot && Number.isFinite(snapshot.seq) ? snapshot.seq : 0;
    if (!((app._remoteSeq || 0) > mark)) return { features: restored, kept: 0 };

    const seqs = app._remoteSeqById || new Map();
    const remote = (id) => (seqs.get(id) || 0) > mark;
    const currentById = new Map();
    for (let i = 0; i < current.length; i++) currentById.set(current[i].id, current[i]);

    const features = [];
    const seen = new Set();
    let kept = 0;
    for (const feat of restored) {
      seen.add(feat.id);
      if (!remote(feat.id)) { features.push(feat); continue; }
      const cur = currentById.get(feat.id);
      if (cur) features.push(cur);
      if (!cur || cur !== feat) kept++;
    }
    for (const cur of current) {
      if (!seen.has(cur.id) && remote(cur.id)) { features.push(cur); kept++; }
    }
    return { features, kept };
  }

  static _notifyKept(kept) {
    if (!(kept > 0)) return;
    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Alterações de colegas preservadas',
      mensagem: `${kept} feição(ões) alterada(s) por outro operador depois da sua ação foram mantidas.`,
      duracao: 4000
    });
  }

  static _notifyDiffToCollab(app, oldFeatures, diff) {
    if (!app || !app.collabHub || !diff) return;
    const oldIds = new Set((oldFeatures || []).map(f => f && f.id));
    if (Array.isArray(diff.toDelete)) {
      diff.toDelete.forEach(id => app.collabHub.notifyFeatureDeleted(id));
    }
    if (Array.isArray(diff.toUpsert)) {
      diff.toUpsert.forEach(feat => {
        if (oldIds.has(feat.id)) app.collabHub.notifyFeatureUpdated(feat);
        else app.collabHub.notifyFeatureCreated(feat);
      });
    }
  }

  static _applySnapshot(app, snapshot) {
    const oldFeatures = app.features;
    const reconciled = this.reconcileSnapshot(app, snapshot, oldFeatures);
    app.features = reconciled.features;
    this._notifyKept(reconciled.kept);
    FeatureVisibility.syncFromFeatures(app.projectId, app.features);
    const diff = StorageService.applyDiff(oldFeatures, app.features);
    this._notifyDiffToCollab(app, oldFeatures, diff);
    app.refreshMapAndTable();
    app.saveMetadata(false);
    app.syncRibbon?.();
  }

  static undo(app) {
    if (this.isDrawing(app)) {
      app.mapEngine.undoLastVertex();
      app.syncRibbon?.();
      return;
    }

    if (!app.historyUndo || app.historyUndo.length === 0) {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Nada para desfazer',
        mensagem: 'O histórico está vazio.',
        duracao: 1500
      });
      app.syncRibbon?.();
      return;
    }

    if (!app.historyRedo) app.historyRedo = [];
    app.historyRedo.push(this.takeSnapshot(app));
    const previousSnapshot = app.historyUndo.pop();
    this._applySnapshot(app, previousSnapshot);
    UIToast.notificar({ tipo: 'informativo', titulo: 'Desfeito', mensagem: 'Ctrl+Y refaz a ação.', duracao: 1200 });
  }

  static redo(app) {
    if (this.isDrawing(app)) {
      return;
    }

    if (!app.historyRedo || app.historyRedo.length === 0) {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Nada para refazer',
        mensagem: 'O histórico está vazio.',
        duracao: 1500
      });
      app.syncRibbon?.();
      return;
    }

    if (!app.historyUndo) app.historyUndo = [];
    app.historyUndo.push(this.takeSnapshot(app));
    const nextSnapshot = app.historyRedo.pop();
    this._applySnapshot(app, nextSnapshot);
    UIToast.notificar({ tipo: 'informativo', titulo: 'Refeito', mensagem: 'Ctrl+Z desfaz novamente.', duracao: 1200 });
  }
}
