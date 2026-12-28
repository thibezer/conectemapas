/* ==========================================================================
   ConecteMapas - AppBootstrapSync
   Inicialização, hidratação assíncrona do estado (IndexedDB + Hostinger MySQL)
   e loop de sincronização colaborativa em tempo real.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { StorageService } from '../services/StorageService.js';
import { RoadNetworkController } from '../controllers/RoadNetworkController.js';
import { CLOUD_ENABLED } from '../services/Storage/StorageConstants.js';
import { ProjectLifecycle } from '../services/Storage/ProjectLifecycle.js';
import { normalizeFeature } from '../services/MockData.js';
import { FeatureSyncController } from '../controllers/FeatureSyncController.js';
import { LoadingOverlay } from './LoadingOverlay.js';
import { mergeLocalVisibility } from '../services/Storage/LayerVisibility.js';
import { FeatureVisibility } from '../services/Storage/FeatureVisibility.js';
import { BasemapCatalog } from '../services/BasemapCatalog.js';
import { allowAutoReload } from '../services/Storage/ReloadGuard.js';
import { AccessManager } from '../services/Storage/AccessManager.js';
import { geoWorkerClient } from '../services/Workers/GeoWorkerClient.js';
import { RibbonViewController } from '../controllers/RibbonViewController.js';

const WORKER_NORMALIZE_THRESHOLD = 2000;

async function normalizeForHydration(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  if (list.length >= WORKER_NORMALIZE_THRESHOLD && geoWorkerClient?.worker) {
    try {
      const normalized = await geoWorkerClient.normalizeFeaturesAsync(list);
      if (Array.isArray(normalized)) return normalized;
    } catch {}
  }
  return list.map(normalizeFeature);
}

export class AppBootstrapSync {
  /**
   * Carrega o estado síncrono ultra-rápido do LocalStorage (frame zero sem FOUC)
   */
  static loadState(app) {
    const saved = StorageService.loadCurrentProject();
    if (saved && (!saved.id || saved.id === app.projectId)) {
      if (saved.name) app.projectName = saved.name;
      if (Array.isArray(saved.layers) && saved.layers.length > 0) {
        app.layers = saved.layers;
        if (!app.layers.some(l => l.id === app.activeLayerId)) {
          app.activeLayerId = app.layers[0].id;
        }
      }
      if (Array.isArray(saved.features)) {
        const tombstones = StorageService.getLocalTombstones(app.projectId);
        FeatureVisibility.seedIfMissing(app.projectId, saved.features);
        app.features = FeatureVisibility.applyAll(app.projectId, saved.features
          .filter(f => f && f.id && !tombstones.has(f.id))
          .map(normalizeFeature));
      }
      if (Array.isArray(saved.auditLog)) app.auditLog = saved.auditLog;
      if (saved.basemap) {
        app.currentBasemap = saved.basemap;
        app._hasLocalBasemap = true; // o mapa base é escolha de cada operador
      }
      // Semente ainda presente significa que a criação não foi confirmada na nuvem antes do F5
      const pendingSeed = ProjectLifecycle.peekSeed(app.projectId);
      if (pendingSeed) {
        app._projectSeed = pendingSeed;
      }
      StorageService.markMetadataSynced({
        id: app.projectId,
        name: app.projectName,
        basemap: app.currentBasemap,
        layers: app.layers
      });
    } else {
      // Projeto recém-criado pelo app: nome, camadas e enquadramento vêm da semente.
      // Só é removida em loadStateAsync, após confirmar a gravação.
      const seed = ProjectLifecycle.peekSeed(app.projectId);
      if (seed) {
        app.projectName = seed.name;
        if (seed.layers.length > 0) {
          app.layers = seed.layers;
          app.activeLayerId = app.layers[0].id;
        }
        app._projectSeed = seed;
      }
      app.features = [];
      app.auditLog.push({
        id: 'aud_init',
        action: 'Projeto inicializado',
        user: 'Sistema',
        createdAt: Date.now(),
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      });
    }
    const localChat = StorageService.loadChatMessages(app.projectId);
    if (localChat.length > 0) {
      app.chatMessages = localChat;
    }
  }

  /**
   * Hidratação completa e assíncrona do IndexedDB e nuvem
   */
  static async loadStateAsync(app) {
    // Medida emergencial: carga lenta (>5 s) não prende o usuário; libera a tela para ele ir criando
    // enquanto a hidratação termina em segundo plano.
    const releaseTimer = setTimeout(() => {
      if (app._isStorageHydrated) return;
      LoadingOverlay.hide();
      try {
        UIToast.notificar({
          tipo: 'alerta',
          titulo: 'Carregamento demorado',
          mensagem: 'O projeto ainda está carregando em segundo plano. Você já pode criar novas feições.',
          duracao: 6000
        });
      } catch {}
    }, 5000);
    try {
      LoadingOverlay.update('Carregando o projeto…', 'Lendo os dados salvos neste dispositivo.');
      const saved = await StorageService.loadCurrentProjectAsync(app.projectId);
      if (saved) {
        if (saved.name) this.showProjectName(app, saved.name);
        if (Array.isArray(saved.layers) && saved.layers.length > 0) {
          app.layers = saved.layers;
          if (!app.layers.some(l => l.id === app.activeLayerId)) {
            app.activeLayerId = app.layers[0].id;
          }
          const curActive = app.layers.find(l => l.id === app.activeLayerId) || app.layers[0];
          if (curActive) {
            if (app.mapEngine) app.mapEngine.setActiveDrawingLayer(curActive);
            if (app.drawingToolbar) app.drawingToolbar.setActiveLayer(curActive);
            if (app.layerPanel) app.layerPanel.setActiveLayerId(curActive.id);
            if (app.newFeatureModal) app.newFeatureModal.setActiveLayerId(curActive.id);
            if (app.textPromptModal) app.textPromptModal.setActiveLayerId(curActive.id);
          }
        }
        if (Array.isArray(saved.auditLog) && saved.auditLog.length > 0) {
          app.auditLog = saved.auditLog;
          if (app.layerPanel) app.layerPanel.updateAuditLog(app.auditLog);
        }

        if (Array.isArray(saved.features)) {
          const TEST_MOCK_IDS = new Set(['feat-m01', 'feat-m02', 'feat-app-01', 'feat-quadra-a', 'feat-rota-01', 'feat-buffer-01']);
          const tombstones = StorageService.getLocalTombstones(app.projectId);
          const mockDeleteIds = [];
          const cleanedFeatures = saved.features.filter(f => {
            if (!f || !f.id) return false;
            if (TEST_MOCK_IDS.has(f.id)) {
              mockDeleteIds.push(f.id);
              return false;
            }
            if (tombstones.has(f.id)) {
              return false;
            }
            return true;
          });
          if (mockDeleteIds.length > 0) {
            await StorageService.queueFeaturesBulkDelete(mockDeleteIds, app.projectId);
          }

          // Respeita Regra 1 do GEMINI.md: array vazio [] se o projeto estiver limpo
          FeatureVisibility.seedIfMissing(app.projectId, saved.features);
          const normFeatures = await normalizeForHydration(cleanedFeatures);
          if (app._projectClosed) return;
          const visibleFeatures = FeatureVisibility.applyAll(app.projectId, normFeatures);
          app.features = this._mergePendingSessionFeatures(app, visibleFeatures);
          // O desenho é síncrono e pesado: deixa o aviso pintar antes de travar a thread
          if (LoadingOverlay.announceDrawing(app.features.length)) await LoadingOverlay.nextPaint();
          app.refreshMapAndTable(true);
          if (app.layerPanel) app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
          if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
          if (app.bufferModal) app.bufferModal.updateLayers(app.layers);
          if (app.textPromptModal) app.textPromptModal.updateLayers(app.layers);
          if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
        if (RoadNetworkController.touchesStreets(app.features)) RoadNetworkController.schedule(app);
        }
        StorageService.markMetadataSynced({
          id: app.projectId,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers
        });
      }

      const hasLocalFeatures = Array.isArray(app.features) && app.features.length > 0;

      try {
        await StorageService.commitDeltas();
        if (StorageService.hasPendingOfflineDeltas()) {
          await StorageService.flushPendingOfflineDeltas(app.projectId);
        }
      } catch (e) {
        console.warn('[AppBootstrapSync] Commit de deltas pendentes no boot:', e);
      }

      // Projeto recém-criado: confirma nome, camadas e enquadramento antes de remover a semente
      if (app._projectSeed) {
        const seed = app._projectSeed;
        const seedPayload = {
          id: app.projectId,
          name: app.projectName || seed.name,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: Array.isArray(app.features) ? app.features.length : 0,
          ...(seed.center ? { center: seed.center } : {}),
          ...(Number.isFinite(seed.zoom) ? { zoom: seed.zoom } : {})
        };
        if (!CLOUD_ENABLED) {
          ProjectLifecycle.clearSeed(app.projectId);
          app._projectSeed = null;
        } else {
          const synced = await StorageService.syncMetadataToCloud(seedPayload);
          if (synced) {
            ProjectLifecycle.clearSeed(app.projectId);
            app._projectSeed = null;
          }
        }
      }

      // Auto-cura preventiva: se localmente não há feições, SEMPRE consulta a nuvem
      if (!hasLocalFeatures) {
        LoadingOverlay.update('Baixando o projeto da nuvem…', 'Projetos com muitas formas levam alguns segundos. O mapa não travou, aguarde.');
        const hydrated = await this.hydrateFromCloud(app);
        if (!hydrated && saved && AccessManager.getRole(app.projectId) !== 'none') {
          // Fallback se a nuvem estiver indisponível no momento: tenta deltas incrementais
          try {
            const deltaChanges = await StorageService.pullChangesFromCloud(app.projectId);
            if (deltaChanges && (deltaChanges.upserted.length > 0 || deltaChanges.deleted.length > 0 || deltaChanges.layers.length > 0 || deltaChanges.audit?.length > 0 || deltaChanges.chat?.length > 0)) {
              FeatureSyncController.applyRemoteDeltas(app, deltaChanges);
            }
          } catch (e) {
            console.warn('[AppBootstrapSync] Falha no pull de deltas inicial:', e);
          }
        }
      } else {
        try {
          // Reenvia camadas editadas antes do último F5 para a nuvem não reverter o nome/pasta
          if (StorageService.hasPendingLayerSync()) {
            await StorageService.syncMetadataToCloud({
              id: app.projectId,
              name: app.projectName,
              basemap: app.currentBasemap,
              layers: app.layers,
              featureCount: app.features.length
            });
          }
          let pages = 0;
          LoadingOverlay.update('Sincronizando com a nuvem…', 'Buscando alterações feitas por outros operadores.');
          let deltaChanges = await StorageService.pullChangesFromCloud(app.projectId);
          while (deltaChanges && pages < 50) {
            pages++;
            this.applyRemoteProjectName(app, deltaChanges.project);
            if (deltaChanges.upserted.length > 0 || deltaChanges.deleted.length > 0 || deltaChanges.layers.length > 0 || deltaChanges.audit?.length > 0 || deltaChanges.chat?.length > 0) {
              if (deltaChanges.upserted.length >= 100) {
                LoadingOverlay.update(`Aplicando ${LoadingOverlay.formatCount(deltaChanges.upserted.length)} da nuvem…`, 'Projetos com muitas formas levam alguns segundos. O mapa não travou, aguarde.');
                await LoadingOverlay.nextPaint();
              }
              FeatureSyncController.applyRemoteDeltas(app, deltaChanges);
            }
            if (!deltaChanges.hasMore) break;
            deltaChanges = await StorageService.pullChangesFromCloud(app.projectId);
          }
        } catch (e) {
          console.warn('[AppBootstrapSync] Falha no pull de deltas inicial:', e);
        }
      }
    } catch (err) {
      console.warn('[AppBootstrapSync] Erro na hidratação do projeto:', err);
    } finally {
      clearTimeout(releaseTimer);
      app._isStorageHydrated = true;
      try { await this.settleProjectName(app); } catch (e) { console.warn('[AppBootstrapSync] Nome do projeto:', e); }
      try {
        FeatureSyncController.scheduleRefreshStoredMetrics(app);
      } catch (e) {
        console.warn('[AppBootstrapSync] Falha ao agendar verificação de métricas gravadas:', e);
      }
      this.updateSyncChip(app);
      this.startCloudSyncLoop(app);
      LoadingOverlay.hideAfterPaint();
    }
  }

  /** Define o nome do projeto no app e no título do cabeçalho (o nome ao lado do logo). */
  static showProjectName(app, name) {
    app.projectName = name;
    if (app.headerBar) app.headerBar.projectName = name;
    const titleInput = typeof document !== 'undefined' ? document.getElementById('cm-project-name-input') : null;
    if (titleInput) {
      if (document.activeElement !== titleInput) titleInput.value = name;
      titleInput.readOnly = false;
    }
  }

  /** Fim da carga sem nome conhecido: projeto novo de verdade (ganha “Novo Projeto N”) ou nome indisponível (offline). */
  static async settleProjectName(app) {
    if (app.projectName) return;
    if (app._cloudProjectMissing || !CLOUD_ENABLED) {
      const name = await ProjectLifecycle.suggestName();
      this.showProjectName(app, name);
      app.saveMetadata(true);
      return;
    }
    const titleInput = typeof document !== 'undefined' ? document.getElementById('cm-project-name-input') : null;
    if (titleInput) titleInput.placeholder = 'Nome indisponível (sem conexão)';
  }

  /**
   * Traz para este aparelho um nome de projeto alterado em outro lugar.
   * Não sobrescreve enquanto há edição local não enviada ou o campo está em digitação.
   */
  static applyRemoteProjectName(app, remoteProject) {
    const name = remoteProject && typeof remoteProject.name === 'string' ? remoteProject.name.trim() : '';
    if (!name || name === app.projectName) return false;
    if (StorageService.hasPendingLayerSync()) return false;

    const titleInput = typeof document !== 'undefined' ? document.getElementById('cm-project-name-input') : null;
    if (titleInput && document.activeElement === titleInput) return false;

    app.projectName = name;
    if (titleInput) titleInput.value = name;
    if (app.headerBar) app.headerBar.projectName = name;
    StorageService.saveMetadata({
      id: app.projectId,
      name,
      basemap: app.currentBasemap,
      layers: app.layers,
      featureCount: app.features.length
    }, { syncCloud: false });
    return true;
  }

  /**
   * Hidrata o estado da aplicação a partir de um payload da nuvem com resiliência
   */
  static async hydrateFromCloud(app, providedCloudData = null) {
    try {
      const cloudData = providedCloudData || await StorageService.loadProjectFromCloud(app.projectId);
      if (cloudData && cloudData.exists === false) app._cloudProjectMissing = true;
      if (!cloudData || !cloudData.exists) return false;

      let updated = false;

      if (cloudData.project && cloudData.project.name) {
        this.showProjectName(app, cloudData.project.name);
        updated = true;
      }

      if (Array.isArray(cloudData.layers) && cloudData.layers.length > 0) {
        app.layers = mergeLocalVisibility(cloudData.layers, app.layers);
        updated = true;
      }

      if (Array.isArray(cloudData.features)) {
        const tombstones = StorageService.getLocalTombstones(app.projectId);
        const filteredCloud = cloudData.features.filter(f => f && f.id && !tombstones.has(f.id));
        const normCloud = await normalizeForHydration(filteredCloud);
        if (app._projectClosed) return false;
        const visibleCloud = FeatureVisibility.applyAll(app.projectId, normCloud);
        app.features = this._mergePendingSessionFeatures(app, visibleCloud, tombstones);
        FeatureSyncController.invalidateMetricsCheck(app.projectId);
        // Substituição completa pela nuvem: o histórico local não vale mais (restauraria feições antigas)
        app.historyUndo = [];
        app.historyRedo = [];
        updated = true;
      }

      // Mapa base é preferência do operador: o do projeto na nuvem só vale se ele nunca escolheu um aqui
      if (cloudData.project && cloudData.project.basemap && !app._hasLocalBasemap) {
        app.currentBasemap = cloudData.project.basemap;
        if (app.mapEngine) app.mapEngine.setBaseLayer?.(app.currentBasemap);
        if (app.layerPanel) app.layerPanel.currentBasemap = app.currentBasemap;
        const seletor = typeof document !== 'undefined' ? document.getElementById('cm-seletor-mapa-base') : null;
        if (seletor) seletor.mapaBaseAtivo = BasemapCatalog.normalize(app.currentBasemap);
      }

      if (Array.isArray(cloudData.auditLog) && cloudData.auditLog.length > 0) {
        const existingIds = new Set((app.auditLog || []).map(a => a && a.id));
        for (const entry of cloudData.auditLog) {
          if (entry && entry.id && !existingIds.has(entry.id)) {
            existingIds.add(entry.id);
            app.auditLog.push(entry);
            StorageService.logAudit(entry, app.projectId, { syncCloud: false });
          }
        }
        app.auditLog.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
        if (app.auditLog.length > 100) app.auditLog.length = 100;
        app.layerPanel?.updateAuditLog?.(app.auditLog);
      }

      if (Array.isArray(cloudData.chatMessages) && cloudData.chatMessages.length > 0) {
        if (!Array.isArray(app.chatMessages)) app.chatMessages = [];
        const existingIds = new Set(app.chatMessages.map(m => m && m.id));
        for (const msg of cloudData.chatMessages) {
          if (msg && msg.id && !existingIds.has(msg.id)) {
            existingIds.add(msg.id);
            app.chatMessages.push(msg);
          }
        }
        StorageService.saveChatMessages(app.chatMessages, app.projectId);
        app.layerPanel?.updateChatMessages?.(app.chatMessages);
      }

      if (updated) {
        if (LoadingOverlay.announceDrawing(app.features.length)) await LoadingOverlay.nextPaint();
        app.refreshMapAndTable?.(true);
        if (app.layerPanel) {
          const layersWithCounts = typeof app.getLayersWithCounts === 'function' ? app.getLayersWithCounts() : app.layers;
          app.layerPanel.updateLayers(layersWithCounts, app.features);
        }
        if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
        if (app.textPromptModal) app.textPromptModal.updateLayers(app.layers);
        if (app.attributeTable) app.attributeTable.updateData(app.features, app.layers);
        if (RoadNetworkController.touchesStreets(app.features)) RoadNetworkController.schedule(app);
        if (app.mapEngine && app.mapEngine.autoZoomEnabled !== false && app.features.length > 0) {
          setTimeout(() => RibbonViewController.fitAll(app, { silent: true }), 300);
        }

        StorageService.saveMetadata({
          id: app.projectId,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: app.features.length
        }, { syncCloud: false });
        await StorageService.applyRemoteChangesLocally(app.features, [], app.projectId);
      }
      return true;
    } catch (err) {
      console.warn('[AppBootstrapSync] Falha ao hidratar da nuvem:', err);
      return false;
    }
  }

  /**
   * Sincronização colaborativa quase em tempo real sobre PHP/MySQL
   */
  static startCloudSyncLoop(app) {
    // Modo local de testes: sem nuvem não há o que sincronizar
    if (!CLOUD_ENABLED) return;
    const ACTIVE_INTERVAL_MS = 1000;
    const HIDDEN_INTERVAL_MS = 5000;
    const MAX_BACKOFF_MS = 15000;

    if (app._cloudSyncTimer) {
      clearTimeout(app._cloudSyncTimer);
    }
    app._cloudSyncBackoff = ACTIVE_INTERVAL_MS;

    const schedule = (delay) => {
      if (app._cloudSyncTimer) clearTimeout(app._cloudSyncTimer);
      app._cloudSyncTimer = setTimeout(tick, delay);
    };

    const tick = async () => {
      app._cloudSyncTimer = null;
      if (app._cloudSyncRunning || app._projectClosed) return;

      // Projeto protegido sem acesso: o servidor recusaria (401) toda consulta. Ganhar acesso recarrega a página.
      if (AccessManager.getRole(app.projectId) === 'none') {
        schedule(MAX_BACKOFF_MS);
        return;
      }

      if ((typeof document !== 'undefined' && document.hidden) ||
          (typeof navigator !== 'undefined' && !navigator.onLine)) {
        schedule(HIDDEN_INTERVAL_MS);
        return;
      }

      const user = app.collabHub ? app.collabHub.currentUser : null;
      const now = Date.now();
      const rawLat = app._lastCursorLatLng ? app._lastCursorLatLng.lat : undefined;
      const rawLng = app._lastCursorLatLng ? app._lastCursorLatLng.lng : undefined;
      const presenceSig = user
        ? `${user.displayName || user.name || ''}|${user.color || ''}|${Number.isFinite(rawLat) ? rawLat.toFixed(6) : ''},${Number.isFinite(rawLng) ? rawLng.toFixed(6) : ''}`
        : '';
      const shouldWritePresence = !!user && (presenceSig !== app._lastPresenceSig || (now - (app._lastPresenceWriteAt || 0)) >= 4000);
      if (shouldWritePresence) {
        app._lastPresenceSig = presenceSig;
        app._lastPresenceWriteAt = now;
      }
      const presence = user ? (shouldWritePresence ? {
        name: user.displayName || user.name,
        color: user.color,
        lat: rawLat,
        lng: rawLng
      } : { skipWrite: true }) : null;

      if (app.mapEngine && app.mapEngine.isDrawing) {
        // Mantém o heartbeat de presença ativo durante desenhos longos (>12s) sem puxar deltas de feições
        StorageService.pingPresence(app.projectId, presence).then((remPresence) => {
          if (remPresence) FeatureSyncController.applyRemotePresence(app, remPresence);
        }).catch(() => {});
        schedule(ACTIVE_INTERVAL_MS);
        return;
      }

      app._cloudSyncRunning = true;
      let nextDelay = ACTIVE_INTERVAL_MS;
      try {
        if (StorageService.hasPendingOfflineDeltas()) {
          StorageService.flushPendingOfflineDeltas(app.projectId);
        }
        // Camadas editadas offline/sem confirmação: reenvia antes de puxar da nuvem
        if (app._isStorageHydrated && StorageService.hasPendingLayerSync() && !StorageService.hasLayerSyncActive()) {
          await StorageService.syncMetadataToCloud({
            id: app.projectId,
            name: app.projectName,
            basemap: app.currentBasemap,
            layers: app.layers,
            featureCount: app.features.length
          });
        }

        const changes = await StorageService.pullChangesFromCloud(app.projectId, presence);
        if (!changes) {
          app._cloudSyncBackoff = Math.min((app._cloudSyncBackoff || ACTIVE_INTERVAL_MS) * 2, MAX_BACKOFF_MS);
          nextDelay = app._cloudSyncBackoff;
        } else {
          app._cloudSyncBackoff = ACTIVE_INTERVAL_MS;

          // Auto-cura contínua: se o servidor tem feições mas o cliente está com 0 feições locais
          const serverFeatureCount = changes.project ? (changes.project.feature_count ?? changes.project.featureCount) : null;
          if (typeof serverFeatureCount === 'number' && serverFeatureCount > 0 && app.features.length === 0) {
            console.warn(`[AppBootstrapSync] Auto-cura ativada: servidor tem ${serverFeatureCount} feições e local está com 0. Re-hidratando...`);
            await this.hydrateFromCloud(app);
          }

          this.applyRemoteProjectName(app, changes.project);

          const hasUpserted = changes.upserted.length > 0;
          const hasDeleted = changes.deleted.length > 0;
          const hasLayers = changes.layers.length > 0;
          const hasAudit = Array.isArray(changes.audit) && changes.audit.length > 0;
          const hasChat = Array.isArray(changes.chat) && changes.chat.length > 0;
          if (hasUpserted || hasDeleted || hasLayers || hasAudit || hasChat) {
            const changed = FeatureSyncController.applyRemoteDeltas(app, changes);
            if (changed) {
              this.updateSyncChip(app);
            }
          }
          if (changes.presence) {
            FeatureSyncController.applyRemotePresence(app, changes.presence);
          }
          if (changes.hasMore) {
            nextDelay = 0;
          }
        }
      } catch {
        nextDelay = ACTIVE_INTERVAL_MS * 2;
      } finally {
        app._cloudSyncRunning = false;
        schedule(nextDelay);
      }
    };

    if (!app._cloudSyncWakeBound && typeof document !== 'undefined') {
      app._cloudSyncWakeBound = true;
      const wake = () => {
        if (!document.hidden) {
          app._cloudSyncBackoff = ACTIVE_INTERVAL_MS;
          schedule(0);
        }
      };
      document.addEventListener('visibilitychange', wake);
      if (typeof window !== 'undefined') window.addEventListener('online', wake);
    }

    if (!app._remoteReloadBound) {
      app._remoteReloadBound = true;
      StorageService.onRemoteReloadRequired(({ reason }) => {
        this.scheduleSafeReload(app, reason);
      });
    }

    schedule(0);
  }

  /**
   * Executa o recarregamento forçado da página com segurança:
   * aguarda término de desenho ativo no canvas e descarrega deltas pendentes.
   */
  static scheduleSafeReload(app, reason = 'deploy') {
    if (app._reloadScheduled) return;
    if (reason !== 'command' && !allowAutoReload()) return; // trava anti-loop (1 por minuto)
    app._reloadScheduled = true;

    const msg = reason === 'command'
      ? 'O administrador solicitou a atualização da página. Recarregando...'
      : 'Nova atualização do ConecteMapas publicada. Recarregando automaticamente...';

    try {
      UIToast.notificar({
        tipo: 'informativo',
        titulo: 'Atualizando Aplicação',
        mensagem: msg,
        duracao: 4000
      });
    } catch {}

    const attemptReload = async () => {
      if (app.mapEngine && app.mapEngine.isDrawing) {
        setTimeout(attemptReload, 1000);
        return;
      }
      try {
        StorageService.flushSync();
        await StorageService.commitDeltas(app.projectId, { waitForCloud: true });
        await StorageService.waitForCloudPushIdle?.();
      } catch {}
      setTimeout(() => {
        if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
          window.location.reload();
        }
      }, 600);
    };

    attemptReload();
  }

  static updateSyncChip(app) {
    const syncChip = document.getElementById('cm-sync-chip');
    if (!syncChip) return;

    const cloud = StorageService.getCloudStatus();
    let variante = 'sucesso';
    let texto = '● Conectado';
    let title = '';

    const count = Array.isArray(app.features) ? app.features.length : 0;

    if (!CLOUD_ENABLED) {
      variante = 'alerta';
      texto = `● Modo Local (${count})`;
      title = `Ambiente de desenvolvimento: persistência local ativa (${count} feições no IndexedDB). Nada é enviado à Hostinger.`;
    } else if (cloud.syncing) {
      variante = 'alerta';
      texto = '● Salvando...';
      title = 'Gravando alterações em tempo real no banco MySQL';
    } else if (cloud.connected) {
      variante = 'sucesso';
      texto = '● Conectado';
      title = `MySQL Hostinger: Conectado (${cloud.latencyMs || 0}ms) | Banco: ${cloud.database || 'u941736878_conectemapas'} | ${count} feições | Clique para testar conexão`;
    } else if (cloud.error) {
      variante = 'informativo';
      texto = `● Salvo Local (${count})`;
      title = `Banco local ativo no IndexedDB (${count} feições). Nuvem em reconexão: ${cloud.error}`;
    } else {
      variante = 'sucesso';
      texto = `● Salvo (${count})`;
      title = `Persistência ativa (${count} feições no IndexedDB)`;
    }

    // Memoização contra repaints: só toca no DOM se os valores realmente mudaram
    if (syncChip.getAttribute('variante') !== variante) {
      syncChip.setAttribute('variante', variante);
    }
    if (syncChip.textContent !== texto) {
      syncChip.textContent = texto;
    }
    if (syncChip.title !== title) {
      syncChip.title = title;
    }

    if (!syncChip._hasCloudClickHandler) {
      syncChip._hasCloudClickHandler = true;
      syncChip.style.cursor = 'pointer';
      syncChip.addEventListener('click', () => {
        StorageService.checkCloudConnection().then((st) => {
          if (st.connected) {
            UIToast.notificar({
              tipo: 'sucesso',
              titulo: 'Diagnóstico Hostinger MySQL',
              mensagem: `Banco "${st.database}" ativo (${st.latencyMs}ms). Clique duplo para forçar recarga da nuvem.`,
              duracao: 4000
            });
          } else {
            UIToast.notificar({
              tipo: 'alerta',
              titulo: 'Status Hostinger MySQL',
              mensagem: `Modo local ativo (${st.error || 'servidor inacessível'}). Suas edições continuam salvas no navegador.`,
              duracao: 4000
            });
          }
        });
      });
      syncChip.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (app.reloadFromCloud) {
          app.reloadFromCloud();
        }
      });
    }
  }

  /**
   * Preserva feições com alterações locais pendentes feitas enquanto loadStateAsync
   * ou hydrateFromCloud estava em execução (ex.: após releaseTimer de 5s) e filtra tombstones locais.
   */
  static _mergePendingSessionFeatures(app, baseFeatures, tombstones = null) {
    const hasTombstoneFn = typeof StorageService?.getLocalTombstones === 'function';
    const hasPendingFn = typeof StorageService?.hasPendingLocalChange === 'function';
    const delSet = tombstones || (hasTombstoneFn && app?.projectId ? StorageService.getLocalTombstones(app.projectId) : new Set());

    const resolved = Array.isArray(baseFeatures)
      ? baseFeatures.filter(f => f && f.id && !delSet.has(f.id))
      : [];

    const current = Array.isArray(app?.features) ? app.features : [];
    if (current.length === 0 || !hasPendingFn) return resolved;

    const indexById = new Map();
    for (let i = 0; i < resolved.length; i++) {
      indexById.set(resolved[i].id, i);
    }

    for (const localFeat of current) {
      if (!localFeat?.id || delSet.has(localFeat.id)) continue;
      if (!StorageService.hasPendingLocalChange(localFeat.id, app.projectId)) continue;
      if (indexById.has(localFeat.id)) {
        resolved[indexById.get(localFeat.id)] = localFeat;
      } else {
        indexById.set(localFeat.id, resolved.length);
        resolved.push(localFeat);
      }
    }
    return resolved;
  }
}
