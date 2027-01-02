/* ==========================================================================
   ConecteMapas - AppModalsBuilder
   Instanciação e montagem dos modais da aplicação
   ========================================================================== */

import { StorageService } from '../services/StorageService.js';
import { CLOUD_ENABLED } from '../services/Storage/StorageConstants.js';
import { AuthService } from '../services/Storage/AuthService.js';
import { AccessManager } from '../services/Storage/AccessManager.js';
import { PrintCloudStore } from '../services/Storage/PrintCloudStore.js';
import { ProjectLifecycle } from '../services/Storage/ProjectLifecycle.js';
import { ShareModal } from '../components/Modals/ShareModal.js';
import { AuthModal } from '../components/Modals/AuthModal.js';
import { ProjectsScreen } from '../components/Modals/ProjectsScreen.js';
import { GuestNameModal } from '../components/Modals/GuestNameModal.js';
import { ImportExportModal } from '../components/Modals/ImportExportModal.js';
import { ProjectModal } from '../components/Modals/ProjectModal.js';
import { NewFeatureModal } from '../components/Modals/NewFeatureModal.js';
import { NewLayerModal } from '../components/Modals/NewLayerModal.js';
import { TextPromptModal } from '../components/Modals/TextPromptModal.js';
import { BufferModal } from '../components/Modals/BufferModal.js';
import { ShortcutsModal } from '../components/Modals/ShortcutsModal.js';
import { PreferencesModal } from '../components/Modals/PreferencesModal.js';

import { ProjectActionsController } from '../controllers/ProjectActionsController.js';
import { FeatureSyncController } from '../controllers/FeatureSyncController.js';
import { ModifyActionsController } from '../controllers/ModifyActionsController.js';

export class AppModalsBuilder {
  static initModals(app) {
    app.shareModal = new ShareModal({
      getProjectId: () => app.projectId || 'projeto_padrao',
      getProjectName: () => app.projectName,
      getAiSnapshot: () => ({
        project: {
          id: app.projectId || 'projeto_padrao',
          name: app.projectName,
          basemap: app.currentBasemap,
          center: app.mapEngine?.map ? [app.mapEngine.map.getCenter().lat, app.mapEngine.map.getCenter().lng] : null,
          zoom: app.mapEngine?.map ? app.mapEngine.map.getZoom() : null
        },
        layers: app.layers || [],
        features: app.features || []
      }),
      onSyncBeforeShare: async () => {
        return await StorageService.saveProjectToCloud({
          id: app.projectId || 'projeto_padrao',
          name: app.projectName,
          basemap: app.currentBasemap,
          layers: app.layers,
          features: app.features,
          center: app.mapEngine?.map ? [app.mapEngine.map.getCenter().lat, app.mapEngine.map.getCenter().lng] : [-23.7661, -53.3206],
          zoom: app.mapEngine?.map ? app.mapEngine.map.getZoom() : 14
        });
      }
    });
    app.shareModal.render(document.getElementById('share-modal-mount'));

    app.authModal = new AuthModal({
      currentProjectId: app.projectId,
      getCurrentProjectId: () => app.projectId,
      onInviteAccepted: ({ projectId }) => app.openProjectAfterInvite(projectId)
    });
    app.authModal.render(document.getElementById('auth-modal-mount'));

    app.projectsScreen = new ProjectsScreen({
      getCurrentProjectId: () => app.projectId,
      getCurrentProject: () => ({
        id: app.projectId,
        name: app.projectName,
        featureCount: Array.isArray(app.features) ? app.features.length : 0
      }),
      getClaimMode: () => ProjectLifecycle.getClaimMode({ cloudEnabled: CLOUD_ENABLED, loggedIn: AuthService.isLoggedIn() }),
      onCreate: (data) => ProjectActionsController.createProject(app, data),
      onRename: (id, name) => ProjectActionsController.renameProject(app, id, name),
      onDelete: (id) => ProjectActionsController.deleteProjectById(app, id),
      onLeave: (id) => AuthService.leaveProject(id),
      onOpenInvite: () => app.authModal && app.authModal.openInvite(''),
      onOpenAccount: () => app.authModal.open('account')
    });
    app.projectsScreen.render(document.getElementById('projects-screen-mount'));

    app.guestNameModal = new GuestNameModal({
      onNameSet: () => app.applyAccount(null),
      onOpenLogin: () => app.authModal.open('login')
    });
    app.guestNameModal.render(document.getElementById('guest-name-modal-mount'));

    app.importExportModal = new ImportExportModal({
      onExport: (format, options) => ProjectActionsController.handleExport(app, format, options),
      onExportImage: (options) => ProjectActionsController.handleExportImage(app, options),
      onImport: (content, fileName, options) => ProjectActionsController.handleImport(app, content, fileName, options)
    });
    app.importExportModal.render(document.getElementById('import-export-modal-mount'));

    app.projectModal = new ProjectModal({
      getProject: () => ({ id: app.projectId, name: app.projectName }),
      getDeletePermission: () => ProjectLifecycle.canDelete(app.projectId),
      getClaimMode: () => ProjectLifecycle.getClaimMode({ cloudEnabled: CLOUD_ENABLED, loggedIn: AuthService.isLoggedIn() }),
      onCreate: (data) => ProjectActionsController.createProject(app, data),
      onDelete: () => ProjectActionsController.deleteCurrentProject(app),
      onOpenProjectsScreen: () => {
        const tab = typeof window !== 'undefined' ? window.open(AccessManager.buildProjectsUrl(), '_blank') : null;
        if (tab) tab.opener = null;
        else app.projectsScreen && app.projectsScreen.open();
      }
    });
    app.projectModal.render(document.getElementById('project-modal-mount'));

    app.newFeatureModal = new NewFeatureModal({
      layers: app.layers,
      activeLayerId: app.activeLayerId,
      getFeatures: () => app.features,
      onSave: (newFeature) => FeatureSyncController.createFeature(app, newFeature)
    });
    app.newFeatureModal.render(document.getElementById('new-feature-modal-mount'));

    app.textPromptModal = new TextPromptModal({
      layers: app.layers,
      activeLayerId: app.activeLayerId,
      onSave: (newFeature) => {
        FeatureSyncController.handleDrawingCompleted(app, newFeature);
        if (app.mapEngine) app.mapEngine.setTool('select');
      },
      onCancel: () => {
        if (app.mapEngine) app.mapEngine.setTool('select');
      }
    });
    app.textPromptModal.render(document.getElementById('text-prompt-modal-mount'));

    app.bufferModal = new BufferModal({
      app,
      getLayers: () => app.layers,
      onApply: (targets, radius, targetLayerId, opts) => {
        ModifyActionsController.applyBuffer(app, targets, radius, targetLayerId, opts);
      }
    });
    app.bufferModal.render(document.getElementById('buffer-modal-mount'));


    app.newLayerModal = new NewLayerModal({
      onSave: (layerData) => ProjectActionsController.createLayer(app, layerData)
    });
    app.newLayerModal.render(document.getElementById('new-layer-modal-mount'));

    app.shortcutsModal = new ShortcutsModal();
    app.shortcutsModal.render(document.getElementById('shortcuts-modal-mount'));

    app.preferencesModal = new PreferencesModal({
      getState: () => ({
        autoZoom: app.mapEngine?.autoZoomEnabled ?? false,
        popupEnabled: app.mapEngine?.isFeaturePopupEnabled?.() ?? false,
        labelsVisible: app.mapEngine?.isLabelsVisible?.() ?? true,
        quality: app.mapEngine?.getQuality?.() || 'alta'
      }),
      onAutoZoomChange: (enabled) => {
        const isEnabled = app.mapEngine?.setAutoZoomEnabled?.(enabled);
        app.drawingToolbar?.setAutoZoomEnabled?.(isEnabled);
        app.syncRibbon?.();
      },
      onPopupChange: (enabled) => {
        app.mapEngine?.setFeaturePopupEnabled?.(enabled);
        app.syncRibbon?.();
      },
      onLabelsChange: (visible) => {
        const isVisible = app.mapEngine?.setLabelsVisible?.(visible);
        app.headerBar?.updateLabelsVisible?.(isVisible);
      },
      onQualityChange: (quality) => {
        const applied = app.mapEngine?.setQuality?.(quality);
        app.headerBar?.updateCanvasQuality?.(applied);
      }
    });
    app.preferencesModal.render(document.getElementById('preferences-modal-mount'));
  }

  /**
   * Carrega e monta o Compositor de Impressão (inclui jsPDF) sob demanda,
   * retirando vendor-pdf do download inicial do mapa.
   */
  static async ensurePrintComposer(app) {
    if (!app) return null;
    if (app.printComposerModal) return app.printComposerModal;
    if (!app._printComposerPromise) {
      app._printComposerPromise = import('../components/PrintComposer/PrintComposerModal.js')
        .then(({ PrintComposerModal }) => {
          const modal = new PrintComposerModal({
            projectName: app.projectName,
            layers: app.layers,
            features: app.features,
            currentBasemap: app.currentBasemap,
            // Pranchas na nuvem (sem nuvem configurada, ficam só neste navegador)
            clientId: StorageService.getClientId(),
            canWrite: (projectId) => AccessManager.canWrite(projectId),
            onOpenChange: (isOpen) => {
              const readOnly = typeof document !== 'undefined' && document.body.classList.contains('cm-readonly');
              app.drawingToolbar?.setShortcutsEnabled?.(!isOpen && !readOnly);
            },
            createCloudStore: (projectId) => (CLOUD_ENABLED
              ? new PrintCloudStore({
                projectId,
                clientId: StorageService.getClientId(),
                getUserName: () => app.collabHub?.currentUser?.displayName || ''
              })
              : null)
          });
          const mount = typeof document !== 'undefined' ? document.getElementById('print-composer-mount') : null;
          if (mount) modal.render(mount);
          app.printComposerModal = modal;
          return modal;
        })
        .catch((err) => {
          app._printComposerPromise = null;
          throw err;
        });
    }
    return app._printComposerPromise;
  }
}
