/* ==========================================================================
   ConecteMapas - FeatureSyncController
   Responsabilidade Única: Gerenciamento do ciclo de vida das feições
   (criação pós-desenho, edição paramétrica, exclusão e sincronização colaborativa).
   ========================================================================== */

import { normalizeFeature } from '../services/MockData.js';
import { StorageService } from '../services/StorageService.js';
import { mergeLocalVisibility, keepLocalVisibility } from '../services/Storage/LayerVisibility.js';
import { FeatureVisibility } from '../services/Storage/FeatureVisibility.js';
import { ShortcutsController } from './ShortcutsController.js';
import { geoWorkerClient } from '../services/Workers/GeoWorkerClient.js';
import { UIToast } from '@thibezer/ui-components-kit';
import { notifyUndoable } from '../utils/toastHelpers.js';
import { FeatureGeometryUtils } from '../services/MapEngine/FeatureGeometryUtils.js';
import { AppGeometryCoordinator } from '../bootstrap/AppGeometryCoordinator.js';
import { nextFeatureName } from '../utils/featureNaming.js';
import { UrbanParametricSync } from '../services/UrbanParametricSync.js';
import { RoadNetworkController } from './RoadNetworkController.js';

const METRIC_KEYS_BY_TYPE = {
  Polygon: ['Área (ha)', 'Área (m²)', 'Perímetro'],
  LineString: ['Extensão'],
  Circle: ['Raio', 'Área Coberta']
};

const METRICS_VERIFIED_PREFIX = 'cm_metrics_v2_';

function parseMetricNum(str) {
  if (typeof str !== 'string') return NaN;
  const m = str.match(/-?[\d.]+(?:,\d+)?/);
  if (!m) return NaN;
  const raw = m[0].includes(',') ? m[0].replace(/\./g, '').replace(',', '.') : m[0];
  return parseFloat(raw);
}

function isLegacyMetricDiff(oldStr, newStr) {
  if (oldStr === newStr) return false;
  if (typeof oldStr !== 'string' || typeof newStr !== 'string') return true;
  const a = parseMetricNum(oldStr);
  const b = parseMetricNum(newStr);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
  const absDiff = Math.abs(a - b);
  const relDiff = Math.abs(b) > 1e-6 ? absDiff / Math.abs(b) : absDiff;
  // Quantização de 6 casas decimais (~11 cm) gera variação < 0.2%; fórmula legada divergia em ~2.2×
  return relDiff > 0.005 && absDiff > 0.5;
}

/** Verifica se a feição possui métricas legadas divergentes; faz pré-filtro O(1) antes de Vincenty/GRS80. */
function computeLegacyMetricFix(feat, tombstones) {
  if (!feat || !feat.id || !feat.properties || typeof feat.properties !== 'object') return null;
  if (tombstones && tombstones.has(feat.id)) return null;
  const candidateKeys = METRIC_KEYS_BY_TYPE[feat.type];
  if (!candidateKeys || !candidateKeys.some(k => k in feat.properties)) return null;
  const metrics = FeatureGeometryUtils.computeMetricProperties(feat);
  const keys = Object.keys(metrics);
  if (keys.length === 0) return null;
  if (keys.every(k => !(k in feat.properties) || !isLegacyMetricDiff(feat.properties[k], metrics[k]))) return null;
  return { ...feat, properties: { ...feat.properties, ...metrics } };
}

function syncMapAfterBatch(app, deletedSet, upsertedList, forceFullRender = false) {
  const engine = app?.mapEngine;
  if (!engine) return;
  const delCount = deletedSet ? deletedSet.size : 0;
  const upsCount = Array.isArray(upsertedList) ? upsertedList.length : 0;
  const total = delCount + upsCount;

  if (!forceFullRender && total === 0) return;

  const canBatch = typeof engine.renderFeatures === 'function';
  const hasStatus = upsCount > 0 && upsertedList.some(f => f && (f.status || f.properties?.status));
  if (canBatch && (forceFullRender || total > 1 || hasStatus)) {
    if (delCount > 0) {
      if (typeof engine.pruneDeletedSelection === 'function') {
        engine.pruneDeletedSelection(deletedSet);
      } else {
        for (const delId of deletedSet) {
          engine.selectedFeatureIds?.delete?.(delId);
          if (engine.selectedFeatureId === delId) engine.selectedFeatureId = null;
        }
      }
    }
    engine.renderFeatures(app.features, app.layers);
    return;
  }

  if (delCount > 0 && typeof engine.removeFeature === 'function') {
    for (const delId of deletedSet) engine.removeFeature(delId);
  }
  if (upsCount > 0 && typeof engine.updateFeature === 'function') {
    for (const feat of upsertedList) engine.updateFeature(feat, app.layers);
  }
}

const CAD_OPERATION_LABELS = {
  mover: 'Mover', girar: 'Girar', espelhar: 'Espelhar', escalar: 'Escalar', aparar: 'Aparar', estender: 'Estender',
  concordar: 'Concordância', chanfrar: 'Chanfro', matriz: 'Matriz', hachura: 'Hachura'
};

export class FeatureSyncController {
  /** Registra uma entrada na trilha de auditoria (memória, BroadcastChannel, IndexedDB e nuvem). */
  static recordAudit(app, action, detail = '') {
    if (!app || !app.collabHub) return null;
    const audit = app.collabHub.logAudit(action, detail);
    if (!Array.isArray(app.auditLog)) app.auditLog = [];
    app.auditLog.unshift(audit);
    StorageService.logAudit(audit, app.projectId);
    if (app.layerPanel) {
      app.layerPanel.updateAuditLog(app.auditLog);
    }
    return audit;
  }

  /**
   * FLUXO ÚNICO CENTRALIZADO DE CRIAÇÃO DE FEIÇÃO (Item 12)
   * Elimina duplicidades entre CAD, Modais, Clones e Buffers.
   * Garante normalização única, persistência relacional O(1),
   * atualização atômica de UI, histórico, colaboração e mapa.
   */
  static createFeature(app, rawFeature, options = {}) {
    if (!rawFeature) return null;

    const {
      broadcastCollab = true,
      selectInUI = true,
      skipHistory = false,
      skipSave = false
    } = options;

    // 1. Gera nomes e atributos padrão quando não fornecidos
    let defaultName = rawFeature.name;
    let defaultCat = rawFeature.category || 'Geral';
    if (!defaultName) {
      const name = (prefix) => nextFeatureName(app.features, prefix);
      if (rawFeature.type === 'Point') {
        defaultName = name('Ponto');
        defaultCat = 'Marco Topográfico';
      } else if (rawFeature.type === 'LineString') {
        defaultName = name('Rota');
        defaultCat = 'Eixo Viário';
      } else if (rawFeature.type === 'Polygon') {
        defaultName = name('Polígono');
        defaultCat = 'Área Delimitada';
      } else if (rawFeature.type === 'Circle') {
        defaultName = `Buffer (${rawFeature.radius || 500}m)`;
        defaultCat = 'Raio de Cobertura';
      } else if (rawFeature.type === 'Text') {
        defaultName = rawFeature.properties?.text || name('Texto');
        defaultCat = 'Anotação / Rótulo';
      } else {
        defaultName = name('Feição');
      }
    }

    const activeLayer = app.layers.find(l => l.id === app.activeLayerId)
      || app.layers.find(l => l.visible)
      || app.layers[0]
      || { id: 'layer-default', color: '#00E08A' };

    const targetLayer = app.layers.find(l => l.id === rawFeature.layerId) || activeLayer;
    const layerColor = rawFeature.color || (rawFeature.layerId ? targetLayer.color : (activeLayer.color || targetLayer.color || '#00E08A'));

    // 2. Normalização estrita da feição e cálculo de propriedades geométricas
    const initialProps = { ...(rawFeature.properties || {}) };
    // Métricas derivadas da geometria (área elipsoidal, perímetro fechado, extensão, raio)
    const metricProps = FeatureGeometryUtils.computeMetricProperties({ ...rawFeature, coordinates: rawFeature.coordinates });
    for (const [key, value] of Object.entries(metricProps)) {
      if (!initialProps[key]) initialProps[key] = value;
    }

    const newFeature = normalizeFeature({
      ...rawFeature,
      id: rawFeature.id || ('feat-' + Date.now() + '-' + Math.floor(Math.random() * 1000)),
      name: defaultName,
      layerId: targetLayer.id,
      category: defaultCat,
      color: layerColor,
      description: rawFeature.description || '',
      style: {
        fillColor: layerColor,
        fillOpacity: rawFeature.type === 'LineString' ? 1 : 0.35,
        strokeColor: layerColor,
        strokeWidth: (targetLayer?.strokeWidth !== undefined && targetLayer?.strokeWidth !== null)
          ? Number(targetLayer.strokeWidth)
          : 2.5,
        strokeDashArray: (targetLayer?.dashArray !== undefined && targetLayer?.dashArray !== null)
          ? String(targetLayer.dashArray)
          : '',
        markerIcon: 'pin',
        markerSize: 24,
        markerRotation: 0,
        showLabel: false,
        labelField: 'name',
        ...(rawFeature.style || {})
      },
      properties: initialProps,
      createdBy: rawFeature.createdBy || app.collabHub?.currentUser?.displayName || 'Operador',
      createdAt: rawFeature.createdAt || new Date().toISOString()
    });

    // 3. Histórico e Estado em Memória
    if (!skipHistory) {
      app.pushHistory(`Criação de "${newFeature.name}"`);
    }
    app.features.push(newFeature);

    // 4. CanvasMapEngine (o componente cuida de culling espacial e z-index das camadas)
    if (app.mapEngine) {
      app.mapEngine.addFeature(newFeature, app.layers);
    }

    // 5. Persistência Relacional Granular O(1)
    if (!skipSave) {
      app.saveFeature(newFeature);
    }

    // 6. Colaboração em tempo real e Auditoria
    if (app.collabHub) {
      if (broadcastCollab) {
        app.collabHub.notifyFeatureCreated(newFeature);
      }
      FeatureSyncController.recordAudit(app, `Criou feição "${newFeature.name}"`, newFeature.type);
    }

    // 7. Atualizações Coordenadas de UI (sem reflows redundantes)
    if (app.attributeTable) {
      app.attributeTable.updateData(app.features, app.layers);
    }
    if (app.layerPanel) {
      app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
      if (selectInUI) {
        app.layerPanel.setSelectedFeature(newFeature);
      }
    }
    app.updateHUD();


    return newFeature;
  }

  /**
   * INGESTÃO EM LOTE CONSOLIDADA (BATCH/BULK PIPELINE) (Item 13)
   * Processa milhares de feições em um único ciclo atômico:
   * Processa em memória -> Salva lote IndexedDB -> Reconstrói índice -> Renderiza mapa 1x -> Atualiza UI 1x
   */
  static createFeaturesBatch(app, featureList, options = {}) {
    if (!Array.isArray(featureList) || featureList.length === 0) return [];

    const {
      sourceDescription = 'Ingestão em lote',
      skipHistory = false,
      broadcastCollab = false
    } = options;

    const normalized = featureList
      .map(raw => normalizeFeature(raw))
      .filter(f => f && f.coordinates !== null);
    if (normalized.length === 0) return [];

    if (!skipHistory) {
      app.pushHistory(`${sourceDescription} (${normalized.length} feições)`);
    }

    // 1. Ingestão em lote na memória (laço: push(...x) estoura a pilha com dezenas de milhares)
    for (let i = 0; i < normalized.length; i++) app.features.push(normalized[i]);

    // 2. Gravação em lote atômica e assíncrona no IndexedDB
    StorageService.queueFeaturesBulkUpsert(normalized, app.projectId);

    // 3. Atualização única e consolidada de todo o sistema
    app.refreshMapAndTable(true);
    app.saveMetadata(false);

    // 4. Notificação de Colaboração em lote (se aplicável)
    if (app.collabHub) {
      if (broadcastCollab) {
        if (normalized.length > 1 && typeof app.collabHub.notifyFeaturesBatchCreated === 'function') {
          app.collabHub.notifyFeaturesBatchCreated(normalized);
        } else {
          normalized.forEach(f => app.collabHub.notifyFeatureCreated(f));
        }
      }
      FeatureSyncController.recordAudit(app, `${sourceDescription} (${normalized.length} feições)`, 'Lote');
    }

    return normalized;
  }

  /**
   * INGESTÃO EM LOTE CONSOLIDADA VIA WEB WORKER (P1)
   * Processa a normalização massiva fora da thread principal,
   * salvando lotes no IndexedDB e renderizando sem bloquear a interface.
   */
  static async createFeaturesBatchAsync(app, featureList, options = {}) {
    if (!Array.isArray(featureList) || featureList.length === 0) return [];

    const {
      sourceDescription = 'Ingestão em lote assíncrona',
      skipHistory = false,
      broadcastCollab = false
    } = options;

    const rawNormalized = await geoWorkerClient.normalizeFeaturesAsync(featureList);
    const normalized = (rawNormalized || []).filter(f => f && f.coordinates !== null);
    if (normalized.length === 0) return [];

    if (!skipHistory) {
      app.pushHistory(`${sourceDescription} (${normalized.length} feições)`);
    }

    // 1. Ingestão em lote na memória (laço: push(...x) estoura a pilha com dezenas de milhares)
    for (let i = 0; i < normalized.length; i++) app.features.push(normalized[i]);

    // 2. Gravação em lote atômica e assíncrona no IndexedDB
    StorageService.queueFeaturesBulkUpsert(normalized, app.projectId);

    // 3. Atualização única e consolidada de todo o sistema
    app.refreshMapAndTable(true);
    app.saveMetadata(false);

    // 4. Notificação de Colaboração em lote (se aplicável)
    if (app.collabHub) {
      if (broadcastCollab) {
        if (normalized.length > 1 && typeof app.collabHub.notifyFeaturesBatchCreated === 'function') {
          app.collabHub.notifyFeaturesBatchCreated(normalized);
        } else {
          normalized.forEach(f => app.collabHub.notifyFeatureCreated(f));
        }
      }
      FeatureSyncController.recordAudit(app, `${sourceDescription} (${normalized.length} feições)`, 'Lote');
    }

    return normalized;
  }

  /**
   * Delegador para desenho interativo concluído no mapa
   */
  static handleDrawingCompleted(app, rawFeature) {
    return FeatureSyncController.createFeature(app, rawFeature, {
      selectInUI: true
    });
  }

  static _commitRefreshedMetrics(app, changed) {
    if (!changed || changed.length === 0) return;
    StorageService.queueFeaturesBulkUpsert(changed, app.projectId);
    syncMapAfterBatch(app, null, changed, false);
    if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
    if (app.layerPanel) {
      app.layerPanel.updateFeatures(app.features);
      const fresh = changed.find(f => f.id === app.layerPanel.selectedFeature?.id);
      if (fresh) app.layerPanel.refreshSelectedFeature?.(fresh);
    }
  }

  /**
   * Corrige métricas gravadas por versões anteriores (a fórmula antiga de área
   * superestimava ~2,2× e ignorava o lado de fechamento no perímetro).
   * Só regrava feições que já possuem atributos métricos e cujo valor diverge
   * significativamente (ignora ruído de quantização de 6 casas decimais do GeoCompressor,
   * evitando reenfileirar feições como dirty e ressuscitar exclusões ou sobrescrever cores na nuvem).
   * @returns {number} quantidade de feições corrigidas
   */
  static refreshStoredMetrics(app) {
    if (!app || !Array.isArray(app.features)) return 0;

    const changed = [];
    const tombstones = StorageService.getLocalTombstones(app.projectId);
    for (let i = 0; i < app.features.length; i++) {
      const fixed = computeLegacyMetricFix(app.features[i], tombstones);
      if (!fixed) continue;
      app.features[i] = fixed;
      changed.push(fixed);
    }
    FeatureSyncController._commitRefreshedMetrics(app, changed);
    return changed.length;
  }

  /**
   * Marca ou consulta se o projeto já teve suas métricas validadas nesta versão GRS80.
   * Limpar quando uma carga integral da nuvem (`hydrateFromCloud`) trouxer dados novos.
   */
  static invalidateMetricsCheck(projectId) {
    try {
      if (typeof localStorage !== 'undefined' && projectId) {
        localStorage.removeItem(`${METRICS_VERIFIED_PREFIX}${projectId}`);
      }
    } catch {}
  }

  /**
   * Executa a verificação de métricas legadas em fatias ociosas (não bloqueantes) pós-boot,
   * respeitando trocas de projeto, fechamento e edições concorrentes por identidade de objeto.
   */
  static scheduleRefreshStoredMetrics(app) {
    if (!app || !Array.isArray(app.features) || app.features.length === 0) return;
    const startProjectId = app.projectId;
    const cacheKey = startProjectId ? `${METRICS_VERIFIED_PREFIX}${startProjectId}` : '';

    try {
      if (cacheKey && typeof localStorage !== 'undefined' && localStorage.getItem(cacheKey) === '1') {
        return;
      }
    } catch {}

    // Projetos pequenos rodam instantaneamente (~1-20 ms) sem necessidade de fatiamento assíncrono
    if (app.features.length <= 1500) {
      const fixed = FeatureSyncController.refreshStoredMetrics(app);
      try { if (cacheKey && typeof localStorage !== 'undefined') localStorage.setItem(cacheKey, '1'); } catch {}
      if (fixed > 0) console.info(`[AppBootstrapSync] Métricas de ${fixed} feição(ões) recalculadas (área/perímetro).`);
      return;
    }

    if (app._metricsTimer != null) {
      if (app._metricsTimerIdle && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(app._metricsTimer);
      } else {
        clearTimeout(app._metricsTimer);
      }
      app._metricsTimer = null;
      app._metricsTimerIdle = false;
    }

    const snapshot = app.features.slice();
    const tombstones = StorageService.getLocalTombstones(startProjectId);
    const pendingChanges = [];
    let cursor = 0;

    const scheduleSlice = (fn) => {
      if (typeof requestIdleCallback === 'function') {
        app._metricsTimerIdle = true;
        app._metricsTimer = requestIdleCallback(() => fn(), { timeout: 200 });
      } else {
        app._metricsTimerIdle = false;
        app._metricsTimer = setTimeout(fn, 16);
      }
    };

    const step = () => {
      app._metricsTimer = null;
      app._metricsTimerIdle = false;
      if (app._projectClosed || app.projectId !== startProjectId) return;

      const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let processed = 0;
      while (cursor < snapshot.length) {
        const feat = snapshot[cursor];
        const idx = cursor++;
        processed++;
        const fixed = computeLegacyMetricFix(feat, tombstones);
        if (fixed) {
          pendingChanges.push({ idx, expectedRef: feat, fixed });
        }
        if (processed >= 400 || ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart) >= 8) {
          break;
        }
      }

      if (cursor < snapshot.length) {
        scheduleSlice(step);
        return;
      }

      const applied = [];
      if (pendingChanges.length > 0 && Array.isArray(app.features)) {
        const liveTombstones = StorageService.getLocalTombstones(startProjectId);
        let fallbackMap = null;
        for (const item of pendingChanges) {
          if (liveTombstones.has(item.fixed.id) || StorageService.hasPendingLocalChange?.(item.fixed.id, startProjectId)) {
            continue;
          }
          if (app.features[item.idx] === item.expectedRef) {
            app.features[item.idx] = item.fixed;
            applied.push(item.fixed);
            continue;
          }
          if (!fallbackMap) {
            fallbackMap = new Map();
            for (let j = 0; j < app.features.length; j++) {
              if (app.features[j]?.id) fallbackMap.set(app.features[j].id, j);
            }
          }
          const actualIdx = fallbackMap.get(item.fixed.id);
          if (actualIdx !== undefined && app.features[actualIdx] === item.expectedRef) {
            app.features[actualIdx] = item.fixed;
            applied.push(item.fixed);
          }
        }
        FeatureSyncController._commitRefreshedMetrics(app, applied);
      }

      try {
        if (cacheKey && typeof localStorage !== 'undefined') localStorage.setItem(cacheKey, '1');
      } catch {}
      if (applied.length > 0) {
        console.info(`[AppBootstrapSync] Métricas de ${applied.length} feição(ões) recalculadas (área/perímetro).`);
      }
    };

    scheduleSlice(step);
  }

  static updateFeature(app, updatedFeature) {
    const idx = app.features.findIndex(f => f.id === updatedFeature.id);
    if (idx >= 0) {
      // Recalcula as métricas gravadas a cada edição (geometria, raio)
      const metricProps = FeatureGeometryUtils.computeMetricProperties(updatedFeature);
      if (Object.keys(metricProps).length > 0) {
        updatedFeature.properties = { ...(updatedFeature.properties || {}), ...metricProps };
      }

      app.pushHistory(`Edição de "${updatedFeature.name}"`);
      app.features[idx] = updatedFeature;
      app.mapEngine.updateFeature(updatedFeature, app.layers);
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      if (app.layerPanel) {
        app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        // Re-renderiza o inspetor com a versão gravada (métricas recalculadas, bloqueio, camada)
        app.layerPanel.refreshSelectedFeature?.(updatedFeature, { immediate: true });
      }
      app.collabHub.notifyFeatureUpdated(updatedFeature);
      const audit = app.collabHub.logAudit(`Editou feição "${updatedFeature.name}"`, updatedFeature.id);
      app.auditLog.unshift(audit);
      StorageService.logAudit(audit, app.projectId);
      if (app.layerPanel) app.layerPanel.updateAuditLog(app.auditLog);
      app.saveFeature(updatedFeature);
      // Elemento urbano paramétrico: mexer no mestre (vértices, código) regera pista, calçadas, barras, lotes
      UrbanParametricSync.onFeatureUpdated(app, updatedFeature);
      // Mantém o HUD de seleção sincronizado com a referência mais recente (evita reverter cor ao editar vértices/inspecionar)
      AppGeometryCoordinator.updateHUD(app);
      // Edição numa feição selecionada (ex.: cores no inspetor) aparece também na barra de cores
      AppGeometryCoordinator.resyncToolbarWithSelection(app, [updatedFeature.id]);
    }
  }

  /**
   * Resultado de uma ferramenta de edição do mapa (mover, girar, matriz...): altera e cria várias feições num
   * único passo de histórico, com gravação em lote.
   */
  static applyCadTransform(app, { operacao, updated = [], created = [] }) {
    const byId = new Map(updated.map(f => [f.id, f]));
    const changed = app.features.filter(f => byId.has(f.id));
    if (changed.length === 0 && created.length === 0) return;

    const label = `${CAD_OPERATION_LABELS[operacao] || 'Edição'} (${changed.length + created.length} feições)`;
    app.pushHistory(label);
    app.features = app.features.map(f => byId.get(f.id) || f);
    for (const feat of created) app.features.push(feat);
    app.saveFeaturesBulk([...byId.values(), ...created]);
    app.refreshMapAndTable();
    if (created.length > 0) app.saveMetadata?.(false);

    if (app.collabHub) {
      byId.forEach(f => app.collabHub.notifyFeatureUpdated(f));
      created.forEach(f => app.collabHub.notifyFeatureCreated(f));
      FeatureSyncController.recordAudit(app, label, 'Lote');
    }
    byId.forEach(f => {
      UrbanParametricSync.onFeatureUpdated(app, f);
      app.layerPanel?.refreshSelectedFeature?.(f);
    });
    AppGeometryCoordinator.updateHUD(app);
  }

  /**
   * Divisão de polígono: troca a feição original por uma feição por parte (todas as partes, com furos),
   * métricas recalculadas, um passo de histórico e gravação em lote. Feição bloqueada não é dividida.
   */
  static splitFeature(app, target, parts) {
    const current = target ? app.features.find(f => f.id === target.id) : null;
    if (!current) return [];
    if (current.locked === true) {
      FeatureSyncController.notifyLocked(`"${current.name || 'A feição'}"`);
      return [];
    }
    const valid = (parts || []).filter(p => Array.isArray(p) && p.length > 0);
    if (valid.length < 2) return [];

    app.pushHistory('Dividir Polígono');
    const baseName = current.name || 'Polígono';
    const stamp = Date.now();
    const suffix = Math.floor(Math.random() * 1000);
    const pieces = valid.map((coordinates, i) => {
      const piece = {
        ...JSON.parse(JSON.stringify(current)),
        id: `feat_${stamp}_${suffix}_${i + 1}`,
        name: `${baseName} (Parte ${i + 1})`,
        coordinates
      };
      piece.properties = { ...(piece.properties || {}), ...FeatureGeometryUtils.computeMetricProperties(piece) };
      return piece;
    });

    app.features = app.features.filter(f => f.id !== current.id);
    for (const piece of pieces) app.features.push(piece);
    app.removeFeaturesBulk([current.id]);
    app.saveFeaturesBulk(pieces);

    if (app.collabHub) {
      app.collabHub.notifyFeatureDeleted(current.id);
      pieces.forEach(p => app.collabHub.notifyFeatureCreated(p));
      const audit = app.collabHub.logAudit(`Dividiu "${baseName}" em ${pieces.length} partes`, current.id);
      app.auditLog.unshift(audit);
      StorageService.logAudit(audit);
      if (app.layerPanel) app.layerPanel.updateAuditLog(app.auditLog);
    }
    app.layerPanel?.handleSelectedFeatureRemoved?.(current.id);
    app.refreshMapAndTable();

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Polígono Dividido [K]',
      mensagem: `"${baseName}" foi dividido em ${pieces.length} partes.`,
      duracao: 3500
    });
    return pieces;
  }

  /** Feição bloqueada não pode ser excluída nem alterada por atalhos/ações em lote. */
  static isFeatureLocked(app, featureId) {
    const feat = app && Array.isArray(app.features) ? app.features.find(f => f.id === featureId) : null;
    return !!(feat && feat.locked === true);
  }

  static notifyLocked(names) {
    UIToast.notificar({
      tipo: 'alerta',
      titulo: 'Elemento Bloqueado',
      mensagem: `${names} está bloqueado. Desbloqueie no inspetor antes de alterar ou excluir.`,
      duracao: 3500
    });
  }

  static deleteFeature(app, featureId) {
    const feat = app.features.find(f => f.id === featureId);
    if (feat && feat.locked === true) {
      FeatureSyncController.notifyLocked(`"${feat.name || 'A feição'}"`);
      return false;
    }
    if (UrbanParametricSync.refusedMemberDeletions(app.features, [featureId]).length > 0) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Parte de um bloco', mensagem: 'Esta feição é derivada de um bloco. Exclua o bloco inteiro (selecione o mestre).', duracao: 4000 });
      return false;
    }
    const name = feat ? feat.name : featureId;
    app.pushHistory(`Exclusão de "${name}"`);
    // Excluir o mestre de um elemento urbano leva junto os membros derivados (pista, calçadas, barras, lotes)
    const cascade = UrbanParametricSync.expandDeletion(app.features, [featureId]).filter(id => id !== featureId);
    const gone = new Set([featureId, ...cascade]);
    const streetGone = RoadNetworkController.touchesStreets(app.features.filter(f => gone.has(f.id)));
    app.features = app.features.filter(f => !gone.has(f.id));
    if (streetGone) RoadNetworkController.schedule(app);
    app.mapEngine.removeFeature(featureId);
    if (cascade.length > 0) {
      cascade.forEach(id => app.mapEngine.removeFeature(id));
      app.removeFeaturesBulk?.(cascade);
      cascade.forEach(id => app.collabHub?.notifyFeatureDeleted?.(id));
    }
    if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
    if (app.layerPanel) {
      app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
      app.layerPanel.handleSelectedFeatureRemoved?.(featureId);
    }
    app.updateHUD();
    app.collabHub.notifyFeatureDeleted(featureId);
    const audit = app.collabHub.logAudit(`Excluiu feição "${name}"`, featureId);
    app.auditLog.unshift(audit);
    StorageService.logAudit(audit, app.projectId);
    if (app.layerPanel) app.layerPanel.updateAuditLog(app.auditLog);
    app.removeFeature(featureId);

    notifyUndoable(app, { titulo: 'Feição excluída', mensagem: `"${name}" removida.` });
  }

  /**
   * O painel de camadas reconstrói a árvore a cada `updateLayers` (~100–250 ms). Uma rajada de eventos
   * remotos (colega importando ou excluindo centenas de feições) pedia isso a cada evento: agora o primeiro
   * agenda uma única atualização e os seguintes na janela entram nela.
   */
  static scheduleLayerPanelRefresh(app, delayMs = 120) {
    if (!app.layerPanel || app._layerPanelRefreshTimer) return;
    app._layerPanelRefreshTimer = setTimeout(() => {
      app._layerPanelRefreshTimer = null;
      if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
    }, delayMs);
  }

  static handleCollabEvent(app, type, data) {
    if (type === 'cursor:move') {
      if (app.mapEngine && data.user) {
        app.mapEngine.updateRemoteCursor({ ...data.user, name: data.user.displayName || data.user.name }, data.latlng);
      }
    } else if (type === 'feature:created') {
      if (!data.feature || app.features.some(f => f.id === data.feature.id)) return; // eco/reenvio da mesma feição
      if (StorageService.hasLocalTombstone(data.feature.id, app.projectId)) return;
      if (StorageService.hasPendingLocalChange(data.feature.id, app.projectId)) return;
      ShortcutsController.markRemoteTouched(app, [data.feature.id]);
      const incoming = FeatureVisibility.apply(app.projectId, normalizeFeature(data.feature));
      app.features.push(incoming);
      app.mapEngine.updateFeature(incoming, app.layers);
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      FeatureSyncController.scheduleLayerPanelRefresh(app);
      app.updateHUD();

      // Persistência local imediata para que a feição criada pelo colega não desapareça ao recarregar a aba
      StorageService.applyRemoteChangesLocally([incoming], [], app.projectId);
      StorageService.saveMetadata({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers,
        featureCount: app.features.length
      }, { syncCloud: false });

    } else if (type === 'feature:updated') {
      if (!data.feature || StorageService.hasLocalTombstone(data.feature.id, app.projectId)) return;
      if (StorageService.hasPendingLocalChange(data.feature.id, app.projectId)) return;
      const idx = app.features.findIndex(f => f.id === data.feature.id);
      if (idx >= 0) {
        ShortcutsController.markRemoteTouched(app, [data.feature.id]);
        const incoming = FeatureVisibility.apply(app.projectId, normalizeFeature(data.feature));
        app.features[idx] = incoming;
        app.mapEngine.updateFeature(incoming, app.layers);
        if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
        if (app.layerPanel) app.layerPanel.refreshSelectedFeature?.(incoming);
        StorageService.applyRemoteChangesLocally([incoming], [], app.projectId);
      }
    } else if (type === 'feature:deleted') {
      ShortcutsController.markRemoteTouched(app, [data.featureId]);
      app.features = app.features.filter(f => f.id !== data.featureId);
      app.mapEngine.removeFeature(data.featureId);
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      if (app.layerPanel) {
        FeatureSyncController.scheduleLayerPanelRefresh(app);
        app.layerPanel.handleSelectedFeatureRemoved?.(data.featureId);
      }
      app.updateHUD();

      // Persistência local imediata do expurgo
      StorageService.applyRemoteChangesLocally([], [data.featureId], app.projectId);
      StorageService.saveMetadata({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers,
        featureCount: app.features.length
      }, { syncCloud: false });

    } else if (type === 'features:batch-created' || type === 'features:batch-updated') {
      const list = Array.isArray(data.features) ? data.features : [];
      if (list.length === 0) return;
      const indexById = new Map(app.features.map((f, i) => [f.id, i]));
      const tombstones = StorageService.getLocalTombstones(app.projectId);
      const valid = [];
      const touchedIds = [];
      for (const rawFeat of list) {
        if (!rawFeat || !rawFeat.id) continue;
        if (tombstones.has(rawFeat.id) || StorageService.hasPendingLocalChange(rawFeat.id, app.projectId)) continue;
        const normalized = FeatureVisibility.apply(app.projectId, normalizeFeature(rawFeat));
        const existingIdx = indexById.get(normalized.id);
        if (existingIdx !== undefined) {
          app.features[existingIdx] = normalized;
        } else {
          indexById.set(normalized.id, app.features.length);
          app.features.push(normalized);
        }
        valid.push(normalized);
        touchedIds.push(normalized.id);
      }
      if (valid.length === 0) return;
      ShortcutsController.markRemoteTouched(app, touchedIds);
      app.mapEngine?.renderFeatures?.(app.features, app.layers);
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      FeatureSyncController.scheduleLayerPanelRefresh(app);
      app.updateHUD?.();
      StorageService.applyRemoteChangesLocally(valid, [], app.projectId);
      StorageService.saveMetadata({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers,
        featureCount: app.features.length
      }, { syncCloud: false });

    } else if (type === 'features:batch-deleted') {
      const ids = Array.isArray(data.featureIds) ? data.featureIds.filter(Boolean) : [];
      if (ids.length === 0) return;
      const delSet = new Set(ids.filter(id => !StorageService.hasPendingLocalChange(id, app.projectId)));
      if (delSet.size === 0) return;
      const validIds = Array.from(delSet);
      ShortcutsController.markRemoteTouched(app, validIds);
      app.features = app.features.filter(f => !delSet.has(f.id));
      syncMapAfterBatch(app, delSet, [], false);
      for (const delId of validIds) {
        app.layerPanel?.handleSelectedFeatureRemoved?.(delId);
      }
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      FeatureSyncController.scheduleLayerPanelRefresh(app);
      app.updateHUD?.();
      StorageService.applyRemoteChangesLocally([], validIds, app.projectId);
      StorageService.saveMetadata({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers,
        featureCount: app.features.length
      }, { syncCloud: false });

    } else if (type === 'layer:created') {
      if (data.layer && !app.layers.some(l => l.id === data.layer.id)) {
        const created = keepLocalVisibility(data.layer, null);
        app.layers.push(created);
        StorageService.saveLayer(created, app.projectId);
        StorageService.saveMetadata({
          id: app.projectId,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: app.features.length
        }, { syncCloud: false });
        app.mapEngine?.renderFeatures?.(app.features, app.layers);
        if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
        if (app.bufferModal) app.bufferModal.updateLayers?.(app.layers);
        if (app.textPromptModal) app.textPromptModal.updateLayers?.(app.layers);
        if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      }
    } else if (type === 'layer:updated') {
      if (data.layer && !StorageService.hasPendingLayerSync()) {
        const lIdx = app.layers.findIndex(l => l.id === data.layer.id);
        if (lIdx >= 0) {
          const merged = keepLocalVisibility(data.layer, app.layers[lIdx]);
          app.layers[lIdx] = merged;
          StorageService.saveLayer(merged, app.projectId);
          StorageService.saveMetadata({
            id: app.projectId,
            name: app.projectName,
            basemap: app.currentBasemap,
            layers: app.layers,
            featureCount: app.features.length
          }, { syncCloud: false });
          if (app.mapEngine) {
            app.mapEngine.setLayerColor?.(data.layer.id, data.layer.color);
            app.mapEngine.setLayerStroke?.(data.layer.id, merged.strokeWidth, merged.dashArray);
            // visible e opacity são preferências locais (keepLocalVisibility já os preservou)
          }
          if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
          if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
        }
      }
    } else if (type === 'layer:deleted') {
      if (data.layerId && app.layers.length > 1) {
        const deletedLayer = app.layers.find(l => l.id === data.layerId);
        const fallback = (data.fallbackLayerId && app.layers.find(l => l.id === data.fallbackLayerId && l.id !== data.layerId))
          || app.layers.find(l => l.id !== data.layerId && !l.isGroup)
          || app.layers.find(l => l.id !== data.layerId);
        if (fallback) {
          const moved = [];
          app.features.forEach(f => {
            if (f && f.layerId === data.layerId) { f.layerId = fallback.id; moved.push(f.id); }
          });
          ShortcutsController.markRemoteTouched(app, moved);
        }
        app.layers.forEach(l => {
          if (l && l.id !== data.layerId && l.parentId === data.layerId) {
            l.parentId = deletedLayer?.parentId ?? null;
          }
        });
        app.layers = app.layers.filter(l => l.id !== data.layerId);
        StorageService.deleteLayer(data.layerId, fallback ? fallback.id : null, app.projectId);
        if (app.activeLayerId === data.layerId && fallback && typeof app.setActiveLayer === 'function') {
          app.setActiveLayer(fallback.id, false);
        }
        StorageService.saveMetadata({
          id: app.projectId,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: app.features.length
        }, { syncCloud: false });
        if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
        app.refreshMapAndTable?.(true);
      }
    } else if (type === 'layers:reordered') {
      if (Array.isArray(data.layers) && data.layers.length > 0 && !StorageService.hasPendingLayerSync()) {
        app.layers = mergeLocalVisibility(data.layers, app.layers).map((l, idx) => ({ ...l, order: idx }));
        app.mapEngine?.reorderLayers?.(app.layers);
        StorageService.saveLayersBatch(app.layers, app.projectId);
        StorageService.saveMetadata({
          id: app.projectId,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: app.features.length
        }, { syncCloud: false });
        if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
      }
    } else if (type === 'chat:message') {
      if (data.message) {
        if (Array.isArray(app.chatMessages) && !app.chatMessages.some(m => m && m.id === data.message.id)) {
          app.chatMessages.push(data.message);
        }
        if (app.layerPanel) {
          app.layerPanel.addChatMessage(data.message);
        }
        StorageService.saveChatMessages(app.chatMessages || app.layerPanel?.chatMessages || [], app.projectId);
      }
    } else if (type === 'audit:log') {
      if (data.entry && !app.auditLog.some(a => a && a.id === data.entry.id)) {
        app.auditLog.unshift(data.entry);
        StorageService.logAudit(data.entry, app.projectId, { syncCloud: false });
        if (app.layerPanel) {
          app.layerPanel.updateAuditLog(app.auditLog);
        }
      }
    } else if (type === 'user:joined' || type === 'user:presence' || type === 'user:left') {
      if (type === 'user:left' && data?.userId && app.mapEngine?.removeRemoteCursor) {
        app.mapEngine.removeRemoteCursor(data.userId);
      }
      const list = app.collabHub ? app.collabHub.getActiveCollaboratorsList() : [];
      if (app.headerBar) {
        app.headerBar.updateCollaborators(list);
      }
      if (app.layerPanel) {
        app.layerPanel.updateTeamMembers?.(list);
      }
    }
  }

  /**
   * Aplica deltas recebidos da sincronização na nuvem (multi-dispositivo)
   * Atualiza com segurança a memória, o motor de mapa e o IndexedDB local
   */
  static applyRemoteDeltas(app, { upserted = [], deleted = [], layers = [], audit = [], chat = [], project = null } = {}) {
    if (!app) return false;

    let stateChanged = false;
    let needsMapRender = false;
    const deletedSet = new Set(deleted);
    ShortcutsController.markRemoteTouched(app, [...deletedSet, ...(Array.isArray(upserted) ? upserted.map(f => f && f.id) : [])]);

    // 1. Processa reconciliação de camadas remotas
    let layersChanged = false;
    let layersRemoved = false;
    let layersAdded = false;
    let layersReordered = false;
    if (Array.isArray(layers) && layers.length > 0) {
      // Edição local de camadas ainda não confirmada na nuvem vence: não reverte nome/cor/ordem
      const localLayersPending = StorageService.hasPendingLayerSync();
      for (const remLayer of layers) {
        if (!remLayer || !remLayer.id) continue;
        const localLayer = app.layers.find(l => l.id === remLayer.id);
        if (remLayer.deleted) {
          // Camada excluída por outro operador (as feições chegam já movidas, via upsert)
          if (localLayer && app.layers.length > 1) {
            const fallback = app.layers.find(l => l.id !== remLayer.id && !l.isGroup) || app.layers.find(l => l.id !== remLayer.id);
            const moved = [];
            app.features.forEach(f => { if (f.layerId === remLayer.id) { f.layerId = fallback.id; moved.push(f.id); } });
            app.layers.forEach(l => {
              if (l && l.id !== remLayer.id && l.parentId === remLayer.id) {
                l.parentId = localLayer.parentId ?? null;
              }
            });
            ShortcutsController.markRemoteTouched(app, moved);
            app.layers = app.layers.filter(l => l.id !== remLayer.id);
            StorageService.deleteLayer(remLayer.id, fallback.id, app.projectId);
            layersChanged = true;
            layersRemoved = true;
          }
          continue;
        }
        if (!localLayer) {
          app.layers.push(keepLocalVisibility(remLayer, null));
          layersChanged = true;
          layersAdded = true;
          if (remLayer.order !== undefined) layersReordered = true;
        } else if (!localLayersPending) {
          if (remLayer.name !== undefined && localLayer.name !== remLayer.name) {
            localLayer.name = remLayer.name;
            layersChanged = true;
          }
          if (remLayer.color !== undefined && localLayer.color !== remLayer.color) {
            localLayer.color = remLayer.color;
            app.mapEngine?.setLayerColor?.(localLayer.id, remLayer.color);
            layersChanged = true;
          }
          if (remLayer.parentId !== undefined && (localLayer.parentId ?? null) !== (remLayer.parentId ?? null)) {
            localLayer.parentId = remLayer.parentId ?? null;
            layersChanged = true;
          }
          if (remLayer.isGroup !== undefined && Boolean(localLayer.isGroup) !== Boolean(remLayer.isGroup)) {
            localLayer.isGroup = Boolean(remLayer.isGroup);
            layersChanged = true;
          }
          const remSw = remLayer.strokeWidth ?? null;
          const locSw = localLayer.strokeWidth ?? null;
          const remDa = remLayer.dashArray ?? null;
          const locDa = localLayer.dashArray ?? null;
          if ((remLayer.strokeWidth !== undefined && Number(remSw) !== Number(locSw))
            || (remLayer.dashArray !== undefined && String(remDa ?? '') !== String(locDa ?? ''))) {
            if (remLayer.strokeWidth !== undefined) localLayer.strokeWidth = remSw !== null ? Number(remSw) : undefined;
            if (remLayer.dashArray !== undefined) localLayer.dashArray = remDa !== null ? String(remDa) : undefined;
            app.mapEngine?.setLayerStroke?.(localLayer.id, localLayer.strokeWidth, localLayer.dashArray);
            layersChanged = true;
          }
          // `visible` (olhinho) é preferência local: nunca vem de outro operador
          // `opacity` também é preferência local: só a opacidade inicial de camada nova vem da nuvem
          if (remLayer.order !== undefined && Number(localLayer.order ?? -1) !== Number(remLayer.order)) {
            localLayer.order = Number(remLayer.order);
            layersChanged = true;
            layersReordered = true;
          }
        }
      }
      if (layersChanged) {
        stateChanged = true;
        if (layersReordered) {
          app.layers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
          app.mapEngine?.reorderLayers?.(app.layers);
        }
        if (typeof app.setActiveLayer === 'function' && !app.layers.some(l => l.id === app.activeLayerId) && app.layers.length > 0) {
          app.setActiveLayer(app.layers[0].id, false);
        }
        StorageService.saveLayersBatch(app.layers, app.projectId);
        if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
        if (app.bufferModal) app.bufferModal.updateLayers?.(app.layers);
        if (app.textPromptModal) app.textPromptModal.updateLayers?.(app.layers);
        if (layersRemoved || layersAdded) {
          needsMapRender = true;
        }
      }
    }

    // 2. Processa expurgos remotos (Tombstones)
    const removedIds = new Set();
    if (deletedSet.size > 0) {
      const initialCount = app.features.length;
      app.features = app.features.filter(f => !deletedSet.has(f.id));
      if (app.features.length !== initialCount) {
        stateChanged = true;
        for (const delId of deletedSet) removedIds.add(delId);
      }
    }

    // 3. Processa feições criadas ou atualizadas remotamente
    const validUpserted = [];
    if (Array.isArray(upserted) && upserted.length > 0) {
      // Índice id -> posição: evita varrer app.features inteiro a cada feição recebida
      const indexById = new Map();
      for (let i = 0; i < app.features.length; i++) indexById.set(app.features[i].id, i);
      for (const rawFeat of upserted) {
        if (!rawFeat || !rawFeat.id) continue;
        // Se a feição foi excluída localmente, ignora o upsert remoto (evita ressuscitação)
        if (StorageService.hasLocalTombstone(rawFeat.id, app.projectId)) continue;
        // (Edições locais não confirmadas já são filtradas em StorageService.pullChangesFromCloud,
        // e o loop de sync não consulta a nuvem durante um desenho ativo.)

        const normalized = FeatureVisibility.apply(app.projectId, normalizeFeature(rawFeat));
        const existingIdx = indexById.get(normalized.id);

        if (existingIdx !== undefined) {
          app.features[existingIdx] = normalized;
        } else {
          indexById.set(normalized.id, app.features.length);
          app.features.push(normalized);
        }

        validUpserted.push(normalized);
        stateChanged = true;
      }
    }

    // Consolida atualização no mapa em um único diff/lote em vez de loop O(K·N)
    if (layersRemoved && typeof app.refreshMapAndTable === 'function' && removedIds.size === 0 && validUpserted.length === 0) {
      app.refreshMapAndTable();
    } else {
      syncMapAfterBatch(app, removedIds, validUpserted, needsMapRender);
    }

    // 4. Atualiza UI se houve qualquer modificação em memória
    if (stateChanged) {
      if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
      if (app.layerPanel) {
        app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
        // Inspetor aberto na feição alterada/excluída por um colaborador
        const selId = app.layerPanel.selectedFeature?.id;
        if (selId) {
          if (deletedSet.has(selId)) {
            app.layerPanel.handleSelectedFeatureRemoved?.(selId);
          } else {
            const fresh = app.features.find(f => f.id === selId);
            if (fresh && fresh !== app.layerPanel.selectedFeature) app.layerPanel.refreshSelectedFeature?.(fresh);
          }
        }
      }
      if (app.updateHUD) app.updateHUD();
      AppGeometryCoordinator.resyncToolbarWithSelection(app);
    }

    // Persiste no IndexedDB local sempre que houver deltas remotos válidos (mesmo se a memória já havia removido via BroadcastChannel)
    if (stateChanged || validUpserted.length > 0 || deletedSet.size > 0) {
      StorageService.applyRemoteChangesLocally(validUpserted, deleted, app.projectId);
      StorageService.saveMetadata({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers,
        featureCount: app.features.length
      }, { syncCloud: false });
    }

    // 5. Reconcilia entradas remotas da trilha de auditoria e do chat da equipe
    if (Array.isArray(audit) && audit.length > 0) {
      if (!Array.isArray(app.auditLog)) app.auditLog = [];
      const existingIds = new Set(app.auditLog.map(a => a && a.id));
      let auditAdded = false;
      for (const entry of audit) {
        if (!entry || !entry.id || existingIds.has(entry.id)) continue;
        existingIds.add(entry.id);
        app.auditLog.unshift(entry);
        StorageService.logAudit(entry, app.projectId, { syncCloud: false });
        auditAdded = true;
      }
      if (auditAdded) {
        app.auditLog.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
        if (app.auditLog.length > 100) app.auditLog.length = 100;
        app.layerPanel?.updateAuditLog?.(app.auditLog);
      }
    }

    if (Array.isArray(chat) && chat.length > 0) {
      if (!Array.isArray(app.chatMessages)) app.chatMessages = [];
      const existingIds = new Set(app.chatMessages.map(m => m && m.id));
      let chatAdded = false;
      for (const msg of chat) {
        if (!msg || !msg.id || existingIds.has(msg.id)) continue;
        existingIds.add(msg.id);
        app.chatMessages.push(msg);
        app.layerPanel?.addChatMessage?.(msg);
        chatAdded = true;
      }
      if (chatAdded) {
        StorageService.saveChatMessages(app.chatMessages, app.projectId);
      }
    }

    return stateChanged;
  }

  /**
   * Aplica a presença vinda da nuvem (operadores em outros dispositivos/navegadores):
   * cursores ao vivo no mapa e avatares no cabeçalho.
   * @param {Object} app
   * @param {Array<{id: string, name: string, color: string, lat: number|null, lng: number|null}>} presenceList
   */
  static applyRemotePresence(app, presenceList) {
    if (!app || !Array.isArray(presenceList)) return;

    const seen = new Set();
    for (const p of presenceList) {
      if (!p || !p.id) continue;
      seen.add(p.id);
      const user = { id: p.id, name: p.name || 'Colaborador', color: p.color || '#00E08A', role: { owner: 'Dono', editor: 'Editor', viewer: 'Leitor' }[p.role] || 'Editor', status: 'online' };
      if (app.mapEngine && Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
        app.mapEngine.updateRemoteCursor(user, [p.lat, p.lng]);
      }
    }

    // Remove cursores de quem saiu (apenas os que vieram da presença em nuvem)
    const previous = app._cloudPresenceIds || new Set();
    for (const id of previous) {
      if (!seen.has(id) && app.mapEngine && typeof app.mapEngine.removeRemoteCursor === 'function') {
        app.mapEngine.removeRemoteCursor(id);
      }
    }
    app._cloudPresenceIds = seen;

    if (app.collabHub) {
      app.collabHub.setCloudPresence(presenceList);
      const presenceKey = presenceList.map(p => `${p.id}:${p.name}:${p.color}:${p.role}`).sort().join('|');
      if (presenceKey !== app._cloudPresenceKey) {
        app._cloudPresenceKey = presenceKey;
        if (app.headerBar) {
          app.headerBar.updateCollaborators(app.collabHub.getActiveCollaboratorsList());
        }
      }
      if (app.layerPanel?.activeTab === 'collab') {
        app.layerPanel.updateTeamMembers?.(app.collabHub.getActiveCollaboratorsList());
      }
    }
  }

  /**
   * Bloqueia ou desbloqueia uma camada e todas as suas feições de forma persistente,
   * imutável e sincronizada (histórico, lote local/IDB, mapa e colaboração).
   */
  static toggleLayerLock(app, layerId, isLocked) {
    const layer = (app?.layers || []).find(l => l && l.id === layerId);
    if (!layer) return [];
    const locked = !!isLocked;
    app.pushHistory?.(`${locked ? 'Bloquear' : 'Desbloquear'} camada "${layer.name || layerId}"`);
    layer.locked = locked;
    const updatedFeats = [];
    if (Array.isArray(app.features)) {
      app.features = app.features.map((f) => {
        if (!f || f.layerId !== layerId || !!f.locked === locked) return f;
        const nextFeat = { ...f, locked };
        updatedFeats.push(nextFeat);
        return nextFeat;
      });
    }
    if (updatedFeats.length > 0) {
      app.mapEngine?.renderFeatures?.(app.features, app.layers);
      app.attributeTable?.updateData?.(app.features, app.layers);
      if (typeof app.saveFeaturesBulk === 'function') {
        app.saveFeaturesBulk(updatedFeats);
      } else {
        StorageService.queueFeaturesBulkUpsert(updatedFeats, app.projectId);
        StorageService.commitDeltasDebounced(undefined, app.projectId);
      }
      if (app.collabHub) {
        if (updatedFeats.length > 1 && typeof app.collabHub.notifyFeaturesBatchUpdated === 'function') {
          app.collabHub.notifyFeaturesBatchUpdated(updatedFeats);
        } else {
          updatedFeats.forEach(uf => app.collabHub.notifyFeatureUpdated(uf));
        }
      }
    }
    app.layerPanel?.updateLayers?.(app.getLayersWithCounts?.() || app.layers);
    app.layerPanel?.updateFeatures?.(app.features);
    StorageService.saveLayer(layer, app.projectId);
    if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
    app.saveMetadata?.(true);
    app.updateHUD?.();
    return updatedFeats;
  }
}
