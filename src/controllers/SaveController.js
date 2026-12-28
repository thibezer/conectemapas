/* ==========================================================================
   ConecteMapas - SaveController (SRP Module)
   Responsabilidade Única: Unificar todo o fluxo de salvamento manual do
   projeto (botão "Salvar" na ribbon e atalho Ctrl+S / Cmd+S), evitando
   envios duplicados, bloqueando cliques repetidos e relatando o motivo real
   quando o projeto fica salvo apenas localmente.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { StorageService } from '../services/StorageService.js';
import { CLOUD_ENABLED } from '../services/Storage/StorageConstants.js';
import { notifyProgress } from '../utils/toastHelpers.js';

const DEFAULT_CENTER = [-23.7661, -53.3206];
const DEFAULT_ZOOM = 14;
const _savingApps = new WeakSet();

function readMapView(app) {
  const map = app?.mapEngine?.map;
  if (!map || typeof map.getCenter !== 'function') {
    return { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
  }
  const c = map.getCenter();
  return {
    center: [c.lat, c.lng],
    zoom: typeof map.getZoom === 'function' ? map.getZoom() : DEFAULT_ZOOM
  };
}

function resolveFailureReason(rawError, isOnline = true) {
  if (!isOnline) return 'Sem conexão com a internet';
  if (rawError && typeof rawError === 'string' && rawError.trim()) {
    return rawError.trim();
  }
  return 'Não foi possível confirmar com o servidor agora';
}

export class SaveController {
  /**
   * Indica se há um salvamento manual em andamento para o app informado.
   * @param {Object} app
   * @returns {boolean}
   */
  static isSaving(app) {
    return Boolean(app && _savingApps.has(app));
  }

  /**
   * Executa o salvamento manual completo (local + nuvem quando ativa).
   * Ponto único de entrada para o botão "Salvar" e para o atalho Ctrl+S.
   * @param {Object} app
   * @param {Object} [deps] Dependências opcionais para testes unitários
   * @returns {Promise<{success: boolean, skipped?: boolean, busy?: boolean, localOnly?: boolean, error?: string|null}>}
   */
  static async save(app, deps = {}) {
    if (!app || app._projectClosed) {
      return { success: false, skipped: true };
    }
    if (_savingApps.has(app)) {
      return { success: false, busy: true };
    }

    const storage = deps.storage || StorageService;
    const toast = deps.toast || UIToast;
    const startProgress = deps.notifyProgress || notifyProgress;
    const cloudEnabled = deps.cloudEnabled !== undefined ? deps.cloudEnabled : CLOUD_ENABLED;
    const isOnline = deps.isOnline !== undefined
      ? deps.isOnline
      : (typeof navigator === 'undefined' || navigator.onLine !== false);

    const pid = app.projectId || 'projeto_padrao';
    const features = Array.isArray(app.features) ? app.features : [];
    let progress = null;

    _savingApps.add(app);
    app.headerBar?.setSaveBusy?.(true);

    try {
      app.saveState?.(true, { featuresChanged: true });

      if (!cloudEnabled) {
        toast.notificar({
          tipo: 'sucesso',
          titulo: 'Projeto salvo localmente',
          mensagem: `${features.length} feições gravadas no navegador (modo local de testes).`,
          duracao: 2500
        });
        app._updateSyncChip?.();
        return { success: true, localOnly: true };
      }

      progress = startProgress({
        titulo: 'Sincronizando com a nuvem',
        mensagem: `Gravando ${features.length} feições...`
      });

      const { center, zoom } = readMapView(app);
      const cursor = storage.getSyncCursor(pid);
      const needsFullSave = Boolean(app._cloudProjectMissing || (cursor?.rev || 0) === 0);

      let cloudRes;
      if (needsFullSave) {
        const res = await storage.saveProjectToCloud({
          id: pid,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          features,
          center,
          zoom
        });
        cloudRes = {
          success: Boolean(res && res.success),
          error: res && res.success ? null : resolveFailureReason(res?.error, isOnline)
        };
      } else {
        await storage.commitDeltas(pid, { waitForCloud: true });
        await storage.flushPendingOfflineDeltas(pid);

        const metaOk = await storage.syncMetadataToCloud({
          id: pid,
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          featureCount: features.length,
          center,
          zoom
        });
        await storage.waitForCloudPushIdle();

        const cloudStatus = storage.getCloudStatus?.() || {};
        const hasPending = Boolean(storage.hasPendingOfflineDeltas?.(pid));
        const ok = metaOk !== false && !hasPending;
        cloudRes = {
          success: ok,
          error: ok ? null : resolveFailureReason(cloudStatus.error, isOnline)
        };
      }

      progress?.done?.();
      progress = null;

      if (cloudRes.success) {
        toast.notificar({
          tipo: 'sucesso',
          titulo: 'Projeto salvo na nuvem',
          mensagem: `${features.length} feições sincronizadas. Qualquer pessoa com o link pode visualizar.`,
          duracao: 3500
        });
      } else {
        toast.notificar({
          tipo: 'alerta',
          titulo: 'Salvo Apenas Localmente',
          mensagem: `Salvo no navegador local. Motivo: ${cloudRes.error}.`,
          duracao: 4500
        });
      }

      app._updateSyncChip?.();
      return cloudRes;
    } catch (err) {
      progress?.done?.();
      const reason = resolveFailureReason(err?.message, isOnline);
      toast.notificar({
        tipo: 'alerta',
        titulo: 'Salvo Apenas Localmente',
        mensagem: `Salvo no navegador local. Motivo: ${reason}.`,
        duracao: 4500
      });
      app._updateSyncChip?.();
      return { success: false, error: reason };
    } finally {
      _savingApps.delete(app);
      app.headerBar?.setSaveBusy?.(false);
    }
  }
}
