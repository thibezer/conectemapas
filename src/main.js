/* ==========================================================================
   ConecteMapas - Main Application Entrypoint
   Plataforma Colaborativa de Mapeamento com thibezer/Componentes-UI
   ========================================================================== */

import '@thibezer/ui-components-kit';
import { UIToast } from '@thibezer/ui-components-kit';

import { StorageService } from './services/StorageService.js';
import { DEFAULT_LAYERS } from './services/MockData.js';
import { CollaborationHub } from './services/CollaborationHub.js';
import { AccessManager } from './services/Storage/AccessManager.js';
import { AuthService } from './services/Storage/AuthService.js';
import { GuestIdentity } from './services/Storage/GuestIdentity.js';
import { LoadingOverlay } from './bootstrap/LoadingOverlay.js';
import { allowAutoReload } from './services/Storage/ReloadGuard.js';

import { FeatureSyncController } from './controllers/FeatureSyncController.js';
import { ShortcutsController } from './controllers/ShortcutsController.js';
import { HistoryController } from './controllers/HistoryController.js';
import { ModifyActionsController } from './controllers/ModifyActionsController.js';
import { RibbonViewController } from './controllers/RibbonViewController.js';
import { UrbanToolController } from './controllers/UrbanToolController.js';

import { AppBootstrapSync } from './bootstrap/AppBootstrapSync.js';
import { AppComponentsBuilder } from './bootstrap/AppComponentsBuilder.js';
import { AppGeometryCoordinator } from './bootstrap/AppGeometryCoordinator.js';
import { AppModalsBuilder } from './bootstrap/AppModalsBuilder.js';
import { FeatureVisibility } from './services/Storage/FeatureVisibility.js';

class ConecteMapasApp {
  constructor() {
    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    this.projectId = (urlParams && urlParams.get('project')) ? urlParams.get('project') : 'projeto_padrao';
    StorageService.setCurrentProjectId(this.projectId);
    AccessManager.adoptKeyFromUrl(this.projectId);
    // Link "só pranchas" (?modo=pranchas): a pessoa vê apenas as pranchas; o sistema fica oculto
    this.sheetsOnly = AccessManager.isSheetsOnlyUrl();
    if (this.sheetsOnly) document.body.classList.add('cm-modo-pranchas');
    // Aba separada de Projetos (?tela=projetos): funciona estilo Canva sem fechar o mapa de outra aba
    this.projectsOnly = !this.sheetsOnly && AccessManager.isProjectsOnlyUrl();

    if (typeof window !== 'undefined' && !this.projectsOnly && (!urlParams || !urlParams.get('project'))) {
      try {
        const hash = window.location.hash || '';
        const search = `?project=${encodeURIComponent(this.projectId)}`;
        window.history.replaceState(null, '', `${window.location.pathname}${search}${hash}`);
      } catch {}
    }

    this.projectName = ''; // só o nome real do projeto; vazio enquanto carrega (o cabeçalho mostra “Carregando…”)
    this.layers = [...DEFAULT_LAYERS];
    this.activeLayerId = this.layers[0]?.id || 'layer-1';
    this.features = [];
    this.auditLog = [];
    this.chatMessages = [];
    this.currentBasemap = 'satelite';

    this.mapEngine = null;
    this.collabHub = null;
    this.contextMenu = null;
    this.selectionHUD = null;
    this.measureHUD = null;
    this.headerBar = null;
    this.drawingToolbar = null;
    this.layerPanel = null;
    this.attributeTable = null;
    this.newFeatureModal = null;
    this.textPromptModal = null;
    this.newLayerModal = null;
    this.printComposerModal = null;
    this.shareModal = null;

    this.historyUndo = [];
    this.historyRedo = [];
    this._isStorageHydrated = false;
    this._projectSeed = null;
    this._projectClosed = false;

    this.init();
  }

  init() {
    AppBootstrapSync.loadState(this);
    this.initCollaboration();
    AppComponentsBuilder.initMap(this);
    AppComponentsBuilder.initComponents(this);
    if (this._projectSeed) this.applyProjectSeed(this._projectSeed);
    AppGeometryCoordinator.updateHUD(this);
    const hydration = AppBootstrapSync.loadStateAsync(this);
    if (this.sheetsOnly) this.enterSheetsOnlyMode(hydration);
    if (this.projectsOnly && this.projectsScreen) {
      this.projectsScreen.open({ standalone: true });
      LoadingOverlay.hide();
    }

    StorageService.onCloudStatusChange(() => {
      AppBootstrapSync.updateSyncChip(this);
    });

    StorageService.checkCloudConnection().then(() => {
      AppBootstrapSync.updateSyncChip(this);
    });

    AccessManager.onRoleChange((projectId, role) => {
      if (projectId === this.projectId) this.applyAccessMode(role);
    });
    AuthService.onChange((user) => {
      this.applyAccount(user);
      AccessManager.refresh(this.projectId);
    });
    this.applyAccount(AuthService.getUser());
    AuthService.refresh().then(() => AccessManager.refresh(this.projectId));
    AccessManager.refresh(this.projectId);

    const inviteCode = AccessManager.takeInviteFromUrl();
    if (inviteCode && this.authModal) this.authModal.openInvite(inviteCode);

    // Convidado sem conta e sem nome neste dispositivo: pede o nome (o convite abre o cadastro, não o nome)
    // No link "só pranchas" não há o que identificar: ninguém edita nem aparece no mapa.
    if (!inviteCode && !this.sheetsOnly && !this.projectsOnly) {
      AuthService.refresh().finally(() => {
        if (!AuthService.isLoggedIn() && !GuestIdentity.getName()) this.guestNameModal?.open();
      });
    }

    if (typeof window !== 'undefined') {
      window.abrirModeloCores = (alvo = 'stroke') => this.drawingToolbar?.openColorPicker(alvo);
      const params = new URLSearchParams(window.location.search);
      if (params.get('modelo') === 'cores' || params.get('demo') === 'cores') {
        setTimeout(() => this.drawingToolbar?.openColorPicker('stroke'), 500);
      }
    }
  }

  /**
   * Modo "só pranchas": espera os dados do projeto e abre o compositor em tela cheia, somente leitura,
   * sem botão de fechar. O mapa e os painéis ficam ocultos por CSS (body.cm-modo-pranchas).
   */
  async enterSheetsOnlyMode(hydration) {
    const [, composer] = await Promise.all([
      Promise.resolve(hydration).catch(() => {}),
      AppModalsBuilder.ensurePrintComposer(this)
    ]);
    if (!composer) return;
    composer.enablePresentationMode();
    composer.open(this.projectName, this.layers, this.features, this.currentBasemap, this.projectId);
    LoadingOverlay.hide();
  }

  /**
   * Projeto recém-criado (Novo projeto / Modelos): grava já nome e camadas, local e na nuvem,
   * para que um F5 antes da primeira edição não o devolva ao nome e às camadas padrão.
   */
  applyProjectSeed(seed) {
    if (seed.center && this.mapEngine?.map) this.mapEngine.map.setView(seed.center, seed.zoom || 14, { animate: false });
    this.saveMetadata(true, { center: seed.center, zoom: seed.zoom });
  }

  /**
   * Projeto excluído (aqui ou pelo dono em outro lugar): para de salvar e sincronizar.
   * Sem isso o salvamento ao fechar a página (ou um agendado) recriaria o projeto.
   */
  closeProject() {
    if (this._projectClosed) return;
    this._projectClosed = true;
    if (this._cloudSyncTimer) {
      clearTimeout(this._cloudSyncTimer);
      this._cloudSyncTimer = null;
    }
    if (this._orphanTimer) {
      clearTimeout(this._orphanTimer);
      this._orphanTimer = null;
    }
    if (this._metricsTimer != null) {
      if (this._metricsTimerIdle && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(this._metricsTimer);
      } else {
        clearTimeout(this._metricsTimer);
      }
      this._metricsTimer = null;
      this._metricsTimerIdle = false;
    }
    StorageService.discardPendingWrites();
    document.body.classList.add('cm-readonly');
    this.drawingToolbar?.setShortcutsEnabled(false);
    if (this.mapEngine) this.mapEngine.setTool('select');
  }

  /** Nome da conta no cabeçalho e na presença; o servidor ainda decide o papel. */
  applyAccount(user) {
    if (this.headerBar) this.headerBar.updateAccount(user ? user.name : '');
    // Com conta, o nome do convidado deixa de valer; sem conta, vale o nome guardado no dispositivo
    if (user) GuestIdentity.clear();
    const displayName = user ? user.name : GuestIdentity.getName();
    if (this.collabHub) {
      this.collabHub.setAccountName(displayName || null);
      const list = this.collabHub.getActiveCollaboratorsList();
      this.headerBar?.updateCollaborators(list);
      this.layerPanel?.updateTeamMembers?.(list);
    }
  }

  /** Após aceitar um convite: abre o projeto do convite (recarrega se for outro). */
  openProjectAfterInvite(projectId) {
    if (projectId && projectId !== this.projectId) {
      window.location.assign(AccessManager.buildShareUrl(projectId));
      return;
    }
    AccessManager.refresh(this.projectId);
  }

  /**
   * Reflete o papel de acesso na interface: leitor e "sem acesso" não editam.
   * O servidor é quem garante (403); aqui só evitamos oferecer ações que falhariam.
   */
  applyAccessMode(role) {
    if (role === 'deleted') {
      const alreadyClosed = this._projectClosed;
      this._lastAccessRole = role;
      this.closeProject();
      if (!alreadyClosed && !this._deletingProject) {
        UIToast.notificar({ tipo: 'erro', titulo: 'Projeto excluído', mensagem: 'O dono excluiu este projeto. Nada mais será salvo nele.', duracao: 8000 });
      }
      return;
    }
    // Projeto protegido que estava sem acesso e agora liberou (login/convite): recarrega para baixar os dados
    if (this._lastAccessRole === 'none' && role && role !== 'none' && allowAutoReload()) {
      window.location.reload();
      return;
    }
    this._lastAccessRole = role;
    const readOnly = role === 'viewer' || role === 'none';
    document.body.classList.toggle('cm-readonly', readOnly);
    this.drawingToolbar?.setShortcutsEnabled(!readOnly && !this.printComposerModal?.isOpen);
    if (readOnly && this.mapEngine) this.mapEngine.setTool('select');
    if (this.collabHub) {
      this.collabHub.setRole(role);
      const list = this.collabHub.getActiveCollaboratorsList();
      this.headerBar?.updateCollaborators(list);
      this.layerPanel?.updateTeamMembers?.(list);
    }
    if (role === 'viewer' && !this.sheetsOnly) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Modo leitura', mensagem: 'Você pode visualizar o mapa, mas não editá-lo.', duracao: 5000 });
    } else if (role === 'none') {
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Projeto Protegido',
        mensagem: 'Este projeto é privado. Solicite ao proprietário o link de compartilhamento ou acesse sua conta.',
        duracao: 8000
      });
    }
  }

  initCollaboration() {
    this.collabHub = new CollaborationHub(null, (type, data) => {
      FeatureSyncController.handleCollabEvent(this, type, data);
    }, this.projectId, StorageService.getClientId());
  }

  loadState() {
    AppBootstrapSync.loadState(this);
  }

  loadStateAsync() {
    return AppBootstrapSync.loadStateAsync(this);
  }

  startCloudSyncLoop() {
    AppBootstrapSync.startCloudSyncLoop(this);
  }

  _updateSyncChip() {
    AppBootstrapSync.updateSyncChip(this);
  }

  saveMetadata(isImmediate = false, options = {}) {
    if (this._projectClosed || !this.projectName) return; // sem nome real ainda: nada a gravar
    const payload = {
      id: this.projectId,
      name: this.projectName,
      basemap: this.currentBasemap,
      layers: this.layers,
      auditLog: this.auditLog,
      featureCount: this.features.length
    };
    if (Array.isArray(options.center) && options.center.length === 2 && options.center.every(Number.isFinite)) {
      payload.center = [...options.center];
    }
    if (Number.isFinite(options.zoom)) {
      payload.zoom = options.zoom;
    }

    if (isImmediate) {
      StorageService.saveMetadata(payload, options.syncCloud === false ? { syncCloud: false } : undefined);
    } else {
      StorageService.saveMetadataDebounced(payload, 300);
    }
    this._updateSyncChip();
  }

  saveFeature(feature) {
    if (feature && !this._projectClosed) {
      FeatureVisibility.record(this.projectId, feature); // olhinho alterado por qualquer caminho (inspetor, tabela...)
      StorageService.saveFeature(feature, this.projectId);
      this.saveMetadata(false);
    }
  }

  saveFeaturesBulk(features) {
    if (this._projectClosed || !Array.isArray(features) || features.length === 0) return;
    FeatureVisibility.record(this.projectId, features);
    StorageService.queueFeaturesBulkUpsert(features, this.projectId);
    this.saveMetadata(false);
  }

  removeFeature(featureId) {
    if (featureId) {
      StorageService.deleteFeature(featureId, this.projectId);
      this.saveMetadata(false);
    }
  }

  /** Exclusão em lote: uma gravação de tombstones/fila/IndexedDB e um único saveMetadata. */
  removeFeaturesBulk(featureIds) {
    if (this._projectClosed || !Array.isArray(featureIds) || featureIds.length === 0) return;
    StorageService.queueFeaturesBulkDelete(featureIds, this.projectId);
    this.saveMetadata(false);
  }

  deleteFeature(featureId) {
    return FeatureSyncController.deleteFeature(this, featureId);
  }

  updateFeature(updatedFeature) {
    return FeatureSyncController.updateFeature(this, updatedFeature);
  }

  createFeature(rawFeature, options = {}) {
    return FeatureSyncController.createFeature(this, rawFeature, options);
  }

  createFeaturesBatch(featureList, options = {}) {
    return FeatureSyncController.createFeaturesBatch(this, featureList, options);
  }

  saveState(isImmediate = false, options = { featuresChanged: true }) {
    if (this._projectClosed) return;
    if (options.featuresChanged === false || !this._isStorageHydrated) {
      this.saveMetadata(isImmediate);
      return;
    }

    const payload = {
      id: this.projectId,
      name: this.projectName,
      basemap: this.currentBasemap,
      layers: this.layers,
      features: this.features,
      auditLog: this.auditLog
    };

    if (isImmediate) {
      StorageService.flushSync(payload);
    } else {
      StorageService.saveProjectDebounced(payload, 350);
    }
    this._updateSyncChip();
  }

  flushSaveState() {
    this.saveState(true);
  }

  setActiveLayer(layerId, notify = true) {
    const candidate = this.layers.find(l => l.id === layerId);
    const layer = (candidate && !candidate.isGroup ? candidate : null)
      || this.layers.find(l => !l.isGroup)
      || candidate
      || this.layers[0];
    if (!layer) return;
    this.activeLayerId = layer.id;

    if (this.layerPanel?.setActiveLayerId) this.layerPanel.setActiveLayerId(layer.id);
    if (this.mapEngine?.setActiveDrawingLayer) this.mapEngine.setActiveDrawingLayer(layer);
    if (this.drawingToolbar?.setActiveLayer) {
      this.drawingToolbar.setActiveLayer(layer);
      // Novos desenhos herdam a cor e o traçado da camada, a menos que haja feição selecionada ou espessura manual
      const hasSelection = Boolean(this.layerPanel?.selectedFeature) || (this.layerPanel?.selectedFeatureIds?.size || 0) > 0;
      if (!hasSelection && (layer.color || layer.strokeWidth !== undefined)) {
        const nextColors = {};
        if (layer.color) nextColors.fillColor = layer.color;
        if (!this.drawingToolbar._hasCustomStrokeWidth) {
          nextColors.strokeWidth = (layer.strokeWidth !== undefined && layer.strokeWidth !== null)
            ? Number(layer.strokeWidth)
            : 2.5;
        }
        this.drawingToolbar.setColors(nextColors);
        this.mapEngine?.setActiveDrawingStyles(this.drawingToolbar.getDrawingStyles?.() || this.drawingToolbar.getColors());
      }
    }
    if (this.newFeatureModal?.setActiveLayerId) this.newFeatureModal.setActiveLayerId(layer.id);
    if (this.textPromptModal?.setActiveLayerId) this.textPromptModal.setActiveLayerId(layer.id);
  }

  pushHistory(description = '') {
    HistoryController.pushHistory(this, description);
  }

  /**
   * Salvaguarda: feição cuja camada não existe mais fica invisível para sempre.
   * Agenda uma checagem (com atraso, para não agir durante o carregamento inicial,
   * quando feições podem chegar antes das camadas) e resgata as órfãs para a
   * camada determinística "Recuperadas".
   */
  _scheduleOrphanCheck() {
    if (this._orphanTimer || !this.layers.length) return;
    this._orphanTimer = setTimeout(() => {
      this._orphanTimer = null;
      this.adoptOrphanFeatures();
    }, 4000);
  }

  adoptOrphanFeatures() {
    if (!this.layers.length || !this.features.length) return 0;
    const known = new Set(this.layers.map(l => l.id));
    const orphans = this.features.filter(f => f && f.layerId && !known.has(f.layerId));
    const noLayer = this.features.filter(f => f && !f.layerId);
    const all = [...orphans, ...noLayer];
    if (all.length === 0) return 0;

    const RESCUE_ID = 'layer-recuperadas';
    let rescue = this.layers.find(l => l.id === RESCUE_ID);
    if (!rescue) {
      rescue = { id: RESCUE_ID, name: 'Recuperadas', color: '#F5A524', visible: true, opacity: 1, locked: false, order: this.layers.length };
      this.layers.push(rescue);
      StorageService.saveLayer(rescue, this.projectId);
      if (this.collabHub) this.collabHub.notifyLayerCreated(rescue);
      if (this.newFeatureModal) this.newFeatureModal.updateLayers(this.layers);
      if (this.bufferModal) this.bufferModal.updateLayers(this.layers);
      this.saveMetadata(false);
    }
    all.forEach(f => { f.layerId = RESCUE_ID; });
    StorageService.queueFeaturesBulkUpsert(all, this.projectId);
    console.warn(`[ConecteMapas] ${all.length} feição(ões) órfã(s) movida(s) para "Recuperadas".`);
    UIToast.notificar({
      tipo: 'alerta',
      titulo: 'Feições recuperadas',
      mensagem: `${all.length} feição(ões) estavam sem camada e foram movidas para "Recuperadas".`,
      duracao: 6000
    });
    this.refreshMapAndTable(true);
    return all.length;
  }

  refreshMapAndTable(forceRebuild = false) {
    this._scheduleOrphanCheck();
    this.mapEngine.renderFeatures(this.features, this.layers, forceRebuild);
    if (this.attributeTable) this.attributeTable.updateData(this.features, this.layers);
    if (this.layerPanel) this.layerPanel.updateLayers(this.getLayersWithCounts(), this.features);
    this.updateHUD();
    this.advancedSearch?.refresh();
  }

  getLayersWithCounts() {
    const countMap = new Map();
    for (let i = 0; i < this.features.length; i++) {
      const lid = this.features[i].layerId;
      countMap.set(lid, (countMap.get(lid) || 0) + 1);
    }
    return this.layers.map(layer => ({ ...layer, featureCount: countMap.get(layer.id) || 0 }));
  }

  updateSelectionState(features = []) {
    AppGeometryCoordinator.updateSelectionState(this, features);
  }

  updateHUD() {
    AppGeometryCoordinator.updateHUD(this);
  }

  /** Atualiza o estado dos botões da ribbon (agrupa várias chamadas do mesmo ciclo em uma). */
  syncRibbon() {
    if (this._ribbonSyncQueued) return;
    this._ribbonSyncQueued = true;
    setTimeout(() => {
      this._ribbonSyncQueued = false;
      ModifyActionsController.sync(this);
      RibbonViewController.sync(this);
      UrbanToolController.sync(this);
    }, 0);
  }

  setDrawingTool(tool) {
    AppGeometryCoordinator.setDrawingTool(this, tool);
  }

  getToolName(tool) {
    return AppGeometryCoordinator.getToolName(tool);
  }

  toggleFeatureGeometryVersion(featureId) {
    AppGeometryCoordinator.toggleFeatureGeometryVersion(this, featureId);
  }

  async reloadFromCloud() {
    UIToast.notificar({
      tipo: 'informativo',
      titulo: 'Sincronização Nuvem',
      mensagem: 'Recarregando projeto completo do servidor...',
      duracao: 3000
    });
    try {
      StorageService.resetSyncCursor(this.projectId);
      const success = await AppBootstrapSync.hydrateFromCloud(this);
      if (success) {
        UIToast.notificar({
          tipo: 'sucesso',
          titulo: 'Projeto Atualizado',
          mensagem: `${this.features.length} feições carregadas da nuvem com sucesso.`,
          duracao: 4000
        });
      } else {
        UIToast.notificar({
          tipo: 'alerta',
          titulo: 'Servidor Indisponível',
          mensagem: 'Não foi possível recarregar os dados da Hostinger no momento.',
          duracao: 4000
        });
      }
    } catch (e) {
      console.warn('[App] Erro ao recarregar da nuvem:', e);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.conecteMapasApp = new ConecteMapasApp();
});

window.addEventListener('beforeunload', () => {
  if (window.conecteMapasApp) {
    window.conecteMapasApp.flushSaveState();
    if (window.conecteMapasApp.collabHub) {
      window.conecteMapasApp.collabHub.destroy();
    }
  }
});

window.addEventListener('pagehide', () => {
  if (window.conecteMapasApp) {
    window.conecteMapasApp.flushSaveState();
  }
});

window.addEventListener('online', () => {
  UIToast.notificar({
    tipo: 'sucesso',
    titulo: 'Conexão Restabelecida',
    mensagem: 'De volta online. Sincronizando suas edições com a nuvem.',
    duracao: 3000
  });
});

window.addEventListener('offline', () => {
  UIToast.notificar({
    tipo: 'alerta',
    titulo: 'Modo Offline Ativado',
    mensagem: 'Sem rede. Suas edições continuam salvas localmente.',
    duracao: 4000
  });
});
