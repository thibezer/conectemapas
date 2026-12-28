/* ==========================================================================
   ConecteMapas - AppComponentsBuilder
   Montagem dos componentes de interface e motor cartográfico Leaflet.
   ========================================================================== */

import { UIToast } from '@thibezer/ui-components-kit';
import { AuthService } from '../services/Storage/AuthService.js';
import { AccessManager } from '../services/Storage/AccessManager.js';
import { notifyProgress, copyToClipboardWithToast, notifyUndoable } from '../utils/toastHelpers.js';
import { CanvasMapEngine } from '../services/CanvasMapEngine.js';
import { StorageService } from '../services/StorageService.js';
import { SpatialAlgorithms } from '../services/SpatialAlgorithms.js';
import { FeatureGeometryUtils } from '../services/MapEngine/FeatureGeometryUtils.js';
import { BatchActions } from '../services/BatchActions.js';
import { AdvancedSearchPanel } from '../components/AdvancedSearch/AdvancedSearchPanel.js';
import { UrbanCreationParams } from '../services/UrbanCreationParams.js';

import { HeaderBar } from '../components/HeaderBar.js';
import { DrawingToolbar } from '../components/DrawingToolbar.js';
import { LayerPanel } from '../components/LayerPanel.js';
import { AttributeTable } from '../components/AttributeTable.js';
import { ContextMenu } from '../components/ContextMenu.js';
import { SelectionHUD } from '../components/SelectionHUD.js';
import { MeasureHUD } from '../components/MeasureHUD.js';

import { ProjectActionsController } from '../controllers/ProjectActionsController.js';
import { ShortcutsController } from '../controllers/ShortcutsController.js';
import { FeatureSyncController } from '../controllers/FeatureSyncController.js';
import { AppModalsBuilder } from './AppModalsBuilder.js';
import { SelectionStyleController } from '../controllers/SelectionStyleController.js';
import { ModifyActionsController } from '../controllers/ModifyActionsController.js';
import { RibbonViewController } from '../controllers/RibbonViewController.js';
import { UrbanToolController } from '../controllers/UrbanToolController.js';
import { RoadNetworkController } from '../controllers/RoadNetworkController.js';
import { FeatureVisibility } from '../services/Storage/FeatureVisibility.js';
import { BasemapCatalog } from '../services/BasemapCatalog.js';
import { UrbanParametricSync } from '../services/UrbanParametricSync.js';

/** Máximo de feições selecionadas de uma vez pela Busca Avançada (acima disso a página congela). */
const MAX_SELECTION = 50000;

export class AppComponentsBuilder {
  /** Feições atualmente selecionadas (HUD, painel de camadas ou seleção única). */
  static getSelectedFeatures(app) {
    return SelectionStyleController.getSelectedFeatures(app);
  }

  /** Grava cores nas feições selecionadas (só as propriedades em `changed`). Ver SelectionStyleController. */
  static applyColorsToSelection(app, colors, changed) {
    SelectionStyleController.applyColorsToSelection(app, colors, changed);
  }

  /**
   * Une as feições selecionadas (2 ou mais, todas linhas ou todos polígonos).
   * @param {Object} app
   * @param {boolean} bridge true = liga o que não se toca com um trecho de junção; false = só une o que já está conectado
   */
  static joinSelection(app, bridge) {
    const label = bridge ? 'Unir com Ponte [Shift+J]' : 'Unir Conectadas [J]';
    const selected = AppComponentsBuilder.getSelectedFeatures(app)
      .filter(f => !FeatureSyncController.isFeatureLocked(app, f.id));

    if (selected.length < 2) {
      UIToast.notificar({
        tipo: 'alerta',
        titulo: label,
        mensagem: 'Selecione pelo menos 2 feições desbloqueadas para unir.',
        duracao: 3500
      });
      return;
    }

    const joinRes = SpatialAlgorithms.joinMany(selected, { bridge });
    if (!joinRes.success) {
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Junção não realizada',
        mensagem: joinRes.reason || 'Não foi possível unir as feições selecionadas.',
        duracao: 4500
      });
      return;
    }

    ShortcutsController.pushHistory(app, bridge ? 'Unir Formas com Ponte' : 'Unir Formas');

    // Cada resultado consome suas feições de origem; as demais permanecem intactas
    const consumed = new Set();
    const created = joinRes.results.map((res, n) => {
      res.sources.forEach(i => consumed.add(selected[i].id));
      const base = selected[res.sources[0]];
      const baseStyle = { ...(base.style || {}) };
      if (res.type !== base.type && res.type === 'Polygon') {
        // Linha fechada virou polígono: ganha preenchimento a partir da cor da própria linha
        const fill = base.color || baseStyle.strokeColor || '#00E08A';
        baseStyle.fillColor = baseStyle.fillColor || fill;
        baseStyle.fillOpacity = baseStyle.fillOpacity ?? 0.35;
      }
      const joined = {
        ...JSON.parse(JSON.stringify(base)),
        id: `feat_${Date.now()}_${n}_joined`,
        name: `${base.name || 'Forma Unida'} (União)`,
        type: res.type,
        coordinates: res.coordinates,
        style: baseStyle
      };
      joined.properties = { ...(joined.properties || {}), ...FeatureGeometryUtils.computeMetricProperties(joined) };
      return joined;
    });

    const consumedIds = [...consumed];
    app.features = app.features.filter(f => !consumed.has(f.id));
    created.forEach((feat) => app.features.push(feat));
    if (typeof app.removeFeaturesBulk === 'function') {
      app.removeFeaturesBulk(consumedIds);
    } else {
      StorageService.queueFeaturesBulkDelete(consumedIds, app.projectId);
    }
    if (typeof app.saveFeaturesBulk === 'function') {
      app.saveFeaturesBulk(created);
    } else {
      StorageService.queueFeaturesBulkUpsert(created, app.projectId);
      app.saveMetadata(true);
    }
    if (app.collabHub) {
      consumedIds.forEach(id => app.collabHub.notifyFeatureDeleted(id));
      created.forEach(feat => app.collabHub.notifyFeatureCreated(feat));
      FeatureSyncController.recordAudit(app, `Uniu ${consumedIds.length} feições em ${created.length}`, 'União');
    }
    app.refreshMapAndTable();
    app.mapEngine?.selectFeatures(created.map(f => f.id));

    const bridgeInfo = joinRes.bridges > 0
      ? ` ${joinRes.bridges} trecho(s) de junção criado(s) (${joinRes.bridgeLength.toFixed(1)} m).`
      : '';
    const left = selected.length - consumed.size;
    const leftInfo = left > 0 ? ` ${left} feição(ões) não juntável(is) ou sem conexão foram mantidas intactas.` : '';
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: `Junção Realizada — ${label}`,
      mensagem: `${consumed.size} feição(ões) unida(s) em ${created.length} resultado(s).${bridgeInfo}${leftInfo}`,
      duracao: 4500
    });
  }

  static initMap(app) {
    if (app.mapEngine) {
      app.mapEngine.destroy();
      app.mapEngine = null;
    }

    app.mapEngine = new CanvasMapEngine('map-viewport', {
      center: [-23.7661, -53.3206],
      zoom: 14,
      initialBasemap: app.currentBasemap,
      onToolChange: (tool) => {
        UrbanToolController.clearModeIfExternalTool(app, tool);
        if (app.drawingToolbar) {
          app.drawingToolbar.setActiveTool(tool);
        }
        if (tool === 'measure' || tool === 'measure-area') {
          app.measureHUD?.show(tool === 'measure-area' ? 'area' : 'distance');
        } else {
          app.measureHUD?.hide();
        }
        app.syncRibbon?.();
      },
      onMeasurement: (measurement) => {
        app.measureHUD?.setMeasurement(measurement);
      },
      onFeatureCreated: (rawFeature) => {
        if (UrbanToolController.handleDrawing(app, rawFeature)) return;
        FeatureSyncController.handleDrawingCompleted(app, rawFeature);
      },
      onFeatureUpdated: (updatedFeature) => {
        FeatureSyncController.updateFeature(app, updatedFeature);
      },
      onFeatureOffset: (info) => {
        ModifyActionsController.addOffset(app, info);
      },
      onFeatureScaled: (feature, radiusMeters) => {
        UrbanToolController.applyScale(app, feature, radiusMeters);
      },
      // O kit regerou um bloco (faixa, vegetação): o app grava o que mudou
      resolveFeature: (id) => app.features.find(f => f.id === id),
      onBlockChanged: (change) => {
        UrbanToolController.persistBlock(app, change);
      },
      onBlockMoved: ({ groupId, guide }) => {
        UrbanToolController.moveBlock(app, groupId, guide);
      },
      onTextPromptRequested: (latlng) => {
        if (app.textPromptModal) {
          app.textPromptModal.openWithLocation(latlng);
        }
      },
      onContextMenu: (data) => {
        if (app.contextMenu) {
          app.contextMenu.open(data);
        }
      },
      // Ações dos botões do popup de feição (mesmo comportamento do HUD e do menu de contexto)
      onFeatureAction: (action, feature) => {
        if (!feature || !app.mapEngine) return;
        if (action === 'inspect') {
          if (app.selectionHUD) app.selectionHUD.onInspect(feature);
        } else if (action === 'zoom') {
          app.mapEngine.zoomToFeature(feature.id);
        } else if (action === 'edit-vertex') {
          app.mapEngine.closeFeaturePopup();
          app.mapEngine.startVertexEditing(feature, (updated) => {
            FeatureSyncController.updateFeature(app, updated);
          });
        } else if (action === 'copy-coords') {
          const c = Array.isArray(feature.coordinates) ? feature.coordinates : [feature.coordinates?.lat, feature.coordinates?.lng];
          const text = `${Number(c[0]).toFixed(6)}, ${Number(c[1]).toFixed(6)}`;
          copyToClipboardWithToast(text, 'Coordenadas copiadas');
        }
      },
      onFeatureSelected: (feature) => {
        app.updateSelectionState(feature ? [feature] : []);
      },
      onFeaturesSelected: (features) => {
        app.updateSelectionState(features || []);
      },
      onCursorMove: (latlng) => {
        if (!latlng) return;
        app._lastCursorLatLng = latlng;
        if (app.collabHub) {
          app.collabHub.sendCursorPosition([latlng.lat, latlng.lng]);
        }
      }
    });

    app.mapEngine.setBaseLayer(app.currentBasemap);
    app.mapEngine.renderFeatures(app.features, app.layers);
    if (RoadNetworkController.touchesStreets(app.features)) RoadNetworkController.schedule(app);

    const initialActive = app.layers.find(l => l.id === app.activeLayerId) || app.layers[0];
    if (initialActive && app.mapEngine) {
      app.mapEngine.setActiveDrawingLayer(initialActive);
    }

    // Miniaturas do seletor de mapa base mostram o lugar visível (o kit só recarrega ao mudar de tile)
    const syncBasemapThumbs = () => {
      const seletor = document.getElementById('cm-seletor-mapa-base');
      const map = app.mapEngine?.map;
      if (!seletor || !map) return;
      const c = map.getCenter();
      const z = Math.min(15, Math.max(3, Math.round(map.getZoom()) - 2));
      seletor.setAttribute('centro-miniatura', `${c.lat.toFixed(5)},${c.lng.toFixed(5)},${z}`);
    };
    app.mapEngine.map.on('moveend', syncBasemapThumbs);
    syncBasemapThumbs();
  }

  static initComponents(app) {
    app.headerBar = new HeaderBar({
      projectName: app.projectName,
      collaborators: app.collabHub.getActiveCollaboratorsList(),
      accountName: AuthService.getUser()?.name || '',
      onOpenAccount: () => {
        if (app.projectsScreen?.isOpen) {
          if (app.authModal) app.authModal.open(AuthService.isLoggedIn() ? 'account' : 'login');
          return;
        }
        if (AuthService.isLoggedIn() && app.projectsScreen) {
          const tab = typeof window !== 'undefined' ? window.open(AccessManager.buildProjectsUrl(), '_blank') : null;
          if (tab) tab.opener = null;
          else app.projectsScreen.open();
        } else if (app.authModal) {
          app.authModal.open();
        }
      },
      onOpenProject: () => app.projectModal && app.projectModal.open(),
      onProjectNameChange: (newName) => {
        app.projectName = newName;
        app.saveMetadata(true);
      },
      onSaveProject: async () => {
        app.saveState(true, { featuresChanged: true });
        const progress = notifyProgress({
          titulo: 'Sincronizando com a nuvem',
          mensagem: `Gravando ${app.features.length} feições...`
        });

        const pid = app.projectId || 'projeto_padrao';
        await StorageService.commitDeltas(pid, { waitForCloud: true });
        await StorageService.flushPendingOfflineDeltas(pid);

        const cursor = StorageService.getSyncCursor(pid);
        let cloudRes;
        if (app._cloudProjectMissing || (cursor?.rev || 0) === 0) {
          cloudRes = await StorageService.saveProjectToCloud({
            id: pid,
            name: app.projectName,
            basemap: app.currentBasemap,
            layers: app.layers,
            features: app.features,
            center: app.mapEngine?.map ? [app.mapEngine.map.getCenter().lat, app.mapEngine.map.getCenter().lng] : [-23.7661, -53.3206],
            zoom: app.mapEngine?.map ? app.mapEngine.map.getZoom() : 14
          });
        } else {
          const metaOk = await StorageService.syncMetadataToCloud({
            id: pid,
            name: app.projectName,
            basemap: app.currentBasemap,
            layers: app.layers,
            featureCount: app.features.length,
            center: app.mapEngine?.map ? [app.mapEngine.map.getCenter().lat, app.mapEngine.map.getCenter().lng] : [-23.7661, -53.3206],
            zoom: app.mapEngine?.map ? app.mapEngine.map.getZoom() : 14
          });
          await StorageService.waitForCloudPushIdle();
          const cloudStatus = StorageService.getCloudStatus?.() || {};
          cloudRes = {
            success: metaOk !== false && !StorageService.hasPendingOfflineDeltas(),
            error: cloudStatus.error || null
          };
        }

        progress.done();
        if (cloudRes && cloudRes.success) {
          UIToast.notificar({
            tipo: 'sucesso',
            titulo: 'Projeto salvo na nuvem',
            mensagem: `${app.features.length} feições sincronizadas. Qualquer pessoa com o link pode visualizar.`,
            duracao: 3500
          });
        } else {
          UIToast.notificar({
            tipo: 'alerta',
            titulo: 'Salvo Apenas Localmente',
            mensagem: `Salvo no navegador local. Hostinger: ${cloudRes?.error || 'servidor ocupado'}.`,
            duracao: 4000
          });
        }
        app._updateSyncChip();
      },
      onOpenPrintComposer: async () => {
        try {
          const composer = await AppModalsBuilder.ensurePrintComposer(app);
          composer?.open(app.projectName, app.layers, app.features, app.currentBasemap, app.projectId);
        } catch (err) {
          console.error('[PrintComposer] Falha ao carregar compositor de impressão:', err);
          UIToast.notificar({
            tipo: 'erro',
            titulo: 'Erro ao abrir impressão',
            mensagem: err?.message || 'Não foi possível carregar o módulo de impressão.',
            duracao: 4000
          });
        }
      },
      onToggleFeaturePopup: () => {
        const isEnabled = app.mapEngine?.toggleFeaturePopupEnabled();
        app.headerBar.updateFeaturePopupMode(isEnabled);
        UIToast.notificar({
          tipo: isEnabled ? 'sucesso' : 'informativo',
          titulo: 'Balão de Detalhes',
          mensagem: isEnabled ? 'Popup ativado ao clicar nas formas.' : 'Popup desativado ao clicar nas formas.',
          duracao: 2500
        });
      },
      onToggleLabels: () => {
        const visible = app.mapEngine?.toggleLabelsVisible();
        app.headerBar?.updateLabelsVisible(visible);
        UIToast.notificar({
          tipo: 'informativo',
          titulo: 'Rótulos',
          mensagem: visible ? 'Rótulos visíveis no mapa.' : 'Rótulos ocultos no mapa.',
          duracao: 2000
        });
      },
      onCycleCanvasQuality: () => {
        const nova = app.mapEngine?.cycleQuality();
        app.headerBar?.updateCanvasQuality(nova);
        const mensagens = {
          alta: 'Fidelidade visual máxima: resolução total e animações suaves.',
          media: 'Equilíbrio ideal: LOD otimizado para maior fluidez com muitas formas.',
          baixa: 'Modo alto desempenho: DPR 1 (4x menos pixels em retina), sem animações e simplificação ágil.'
        };
        UIToast.notificar({
          tipo: nova === 'baixa' ? 'alerta' : 'sucesso',
          titulo: `Qualidade do Canvas: ${String(nova || '').toUpperCase()}`,
          mensagem: mensagens[nova] || `Perfil ${nova} ativado.`,
          duracao: 2500
        });
      },
      onOpenAdvancedSearch: () => app.advancedSearch?.toggle(),
      onModifyAction: (id, ctx) => ModifyActionsController.run(app, id, ctx),
      onViewAction: (id) => RibbonViewController.run(app, id),
      onExperimentalAction: (id) => UrbanToolController.run(app, id)
    });
    app.headerBar.render(document.getElementById('header-mount'));
    app.syncRibbon?.();
    if (app.mapEngine) {
      app.headerBar.updateFeaturePopupMode(app.mapEngine.isFeaturePopupEnabled());
      app.headerBar.updateCanvasQuality(app.mapEngine.getQuality());
      app.headerBar.updateLabelsVisible(app.mapEngine.isLabelsVisible());
    }

    const initialLayer = app.layers.find(l => l.id === app.activeLayerId) || app.layers.find(l => !l.isGroup) || app.layers[0];

    app.drawingToolbar = new DrawingToolbar({
      initialTool: 'select',
      snappingEnabled: app.mapEngine?.snappingEnabled ?? true,
      initialSnapTypes: app.mapEngine?.getSnapTypes?.(),
      autoZoomEnabled: app.mapEngine?.autoZoomEnabled ?? true,
      initialFillColor: initialLayer?.color || '#00E08A',
      initialStrokeColor: '#ffffff',
      initialLayer,
      getLayers: () => app.layers || [],
      onSnapTypesChange: (snapTypes) => {
        app.mapEngine?.setSnapTypes?.(snapTypes);
      },
      onSelectLayer: (layerId) => {
        app.setActiveLayer(layerId);
      },
      onToolChange: (tool) => {
        app.mapEngine.setTool(tool);
      },
      onColorChange: (colors, { commit = true, changed } = {}) => {
        // Sempre atualiza o estilo dos próximos desenhos; pré-visualiza no arraste e grava ao confirmar a cor
        if (app.mapEngine) {
          app.mapEngine.setActiveDrawingStyles(colors);
        }
        if (commit) {
          SelectionStyleController.revertStylePreview(app);
          AppComponentsBuilder.applyColorsToSelection(app, colors, changed);
        } else {
          SelectionStyleController.previewColorsOnSelection(app, colors, changed);
        }
      },
      onAction: (action) => {
        if (action === 'locate') {
          ProjectActionsController.locateUser(app);
        } else if (action === 'fit') {
          app.mapEngine.fitAllFeatures();
        } else if (action === 'snap') {
          const isEnabled = app.mapEngine.toggleSnapping();
          app.drawingToolbar.setSnappingEnabled(isEnabled);
          UIToast.notificar({
            tipo: 'info',
            titulo: isEnabled ? 'Ímã / Snap Ativado' : 'Ímã / Snap Desativado',
            mensagem: isEnabled ? 'Atração magnética a vértices ligada [S].' : 'Cursor livre de atração magnética [S].',
            duracao: 1500
          });
        } else if (action === 'auto-zoom') {
          const isEnabled = app.mapEngine.setAutoZoomEnabled(!app.mapEngine.autoZoomEnabled);
          app.drawingToolbar.setAutoZoomEnabled(isEnabled);
          UIToast.notificar({
            tipo: 'info',
            titulo: isEnabled ? 'Zoom Automático Ligado' : 'Zoom Automático Desligado',
            mensagem: isEnabled ? 'O mapa pode enquadrar sozinho ao importar, abrir o projeto ou selecionar fora da vista.' : 'O mapa só dá zoom pelos botões de enquadrar.',
            duracao: 2000
          });
          app.syncRibbon?.();
        } else if (action === 'undo') {
          if (app.mapEngine && (app.mapEngine.isDrawing || (app.mapEngine.drawingEngine && app.mapEngine.drawingEngine.drawingPoints?.length > 0))) {
            app.mapEngine.undoLastVertex();
          } else {
            ShortcutsController.undo(app);
          }
        } else if (action === 'redo') {
          ShortcutsController.redo(app);
        } else if (action === 'clear-selection') {
          if (app.contextMenu) app.contextMenu.close();
          if (app.mapEngine) app.mapEngine.clearSelection();
          if (app.layerPanel) {
            app.layerPanel.selectedFeatureIds.clear();
            app.layerPanel.selectedFeature = null;
            app.layerPanel.updateContent();
          }
          if (app.selectionHUD) app.selectionHUD.hide();
          UIToast.notificar({ tipo: 'info', titulo: 'Seleção Limpa', duracao: 1000 });
        } else if (action === 'delete-feature') {
          const hudFeats = app.selectionHUD?.selectedFeatures || [];
          const panelSelectedIds = app.layerPanel?.selectedFeatureIds ? Array.from(app.layerPanel.selectedFeatureIds) : [];
          if (hudFeats.length > 1) {
            app.layerPanel?.onBulkDelete?.(hudFeats.map(f => f.id));
          } else if (panelSelectedIds.length > 1) {
            app.layerPanel?.onBulkDelete?.(panelSelectedIds);
          } else {
            const singleFeat = hudFeats[0] || app.layerPanel?.selectedFeature || (panelSelectedIds.length === 1 ? app.features.find(f => f.id === panelSelectedIds[0]) : null);
            if (singleFeat && typeof app.deleteFeature === 'function') {
              app.deleteFeature(singleFeat.id);
            } else {
              UIToast.notificar({
                tipo: 'alerta',
                titulo: 'Nenhuma Feição Selecionada',
                mensagem: 'Selecione uma feição para excluir.',
                duracao: 1500
              });
            }
          }
        } else if (action === 'join' || action === 'join-bridge') {
          AppComponentsBuilder.joinSelection(app, action === 'join-bridge');
        }
      }
    });
    app.drawingToolbar.render(document.getElementById('drawing-toolbar-mount'));

    if (initialLayer && app.drawingToolbar) {
      app.drawingToolbar.setActiveLayer(initialLayer);
    }
    // Motor e barra começam alinhados: o que o seletor mostra é o que o próximo desenho usa
    if (app.mapEngine) {
      app.mapEngine.setActiveDrawingStyles(app.drawingToolbar.getDrawingStyles());
    }

    // Configura callbacks do CanvasMapEngine para snapping, eyedropper e split
    if (app.mapEngine) {
      app.mapEngine.onSnappingChange = (enabled) => {
        if (app.drawingToolbar) app.drawingToolbar.setSnappingEnabled(enabled);
        app.syncRibbon?.();
      };
      app.mapEngine.onSnapTypesChange = (snapTypes) => {
        if (app.drawingToolbar) app.drawingToolbar.setSnapTypes(snapTypes);
      };

      app.mapEngine.onEyedropperSampled = (feat) => {
        const targetLayer = app.layers.find(l => l.id === feat.layerId);
        const color = feat.style?.fillColor || feat.color || targetLayer?.color || '#00E08A';
        const stroke = feat.style?.strokeColor || feat.style?.color || feat.color || '#ffffff';
        const fillOpacity = feat.style?.fillOpacity !== undefined ? Number(feat.style.fillOpacity) : undefined;
        const strokeWidth = feat.style?.strokeWidth !== undefined ? Number(feat.style.strokeWidth) : undefined;

        if (app.drawingToolbar) {
          app.drawingToolbar.setColors({ fillColor: color, strokeColor: stroke, fillOpacity, strokeWidth });
        }
        const colors = app.drawingToolbar?.getColors() || { fillColor: color, strokeColor: stroke };
        const styles = app.drawingToolbar?.getDrawingStyles?.() || { ...colors, fillOpacity, strokeWidth };
        app.mapEngine.setActiveDrawingStyles(styles);

        // Copia também opacidade e espessura, quando a feição amostrada as define
        const changed = ['fillColor', 'strokeColor'];
        if (fillOpacity !== undefined) changed.push('fillOpacity');
        if (strokeWidth !== undefined) changed.push('strokeWidth');
        AppComponentsBuilder.applyColorsToSelection(app, { ...colors, fillOpacity, strokeWidth }, changed);

        UIToast.notificar({
          tipo: 'sucesso',
          titulo: 'Estilo Copiado [I]',
          mensagem: `Cores de "${feat.name || 'Feição'}" capturadas com sucesso.`,
          duracao: 2500
        });
      };

      app.mapEngine.onFeatureSplit = (targetFeat, polygons) => {
        FeatureSyncController.splitFeature(app, targetFeat, polygons);
      };

      // Edição de vértices iniciada por qualquer caminho (HUD, inspetor, menu): a barra do componente
      // ocupa o topo, então o HUD de seleção sai e volta ao concluir
      app.mapEngine.onVertexEditChange = (editing) => {
        if (editing) {
          app.selectionHUD?.hide();
        } else {
          const idSet = app.mapEngine.selectedFeatureIds;
          const feats = idSet && idSet.size > 0 ? (app.features || []).filter(f => idSet.has(f.id)) : [];
          app.updateSelectionState(feats);
        }
      };

      app.mapEngine.onSplitFailed = (reason) => {
        UIToast.notificar({
          tipo: 'alerta',
          titulo: 'Divisão não realizada',
          mensagem: reason || 'A linha de corte precisa atravessar o polígono de uma borda a outra.',
          duracao: 3000
        });
      };
    }

    app.layerPanel = new LayerPanel({
      app,
      onSidebarToggle: () => app.syncRibbon?.(),
      layers: app.getLayersWithCounts(),
      features: app.features,
      activeLayerId: app.activeLayerId,
      onLayerSelect: (layerId) => app.setActiveLayer(layerId),
      currentBasemap: app.currentBasemap,
      auditLog: app.auditLog,
      chatMessages: app.chatMessages,
      onLayerToggle: (layerId, isVisible) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (layer) {
          layer.visible = isVisible;
          app.mapEngine.setLayerVisibility(layerId, isVisible);
          // O olhinho é só deste operador: grava local, sem avisar outros nem enviar à nuvem
          StorageService.saveLayer(layer, app.projectId);
          app.saveMetadata();
        }
      },
      onLayerReorder: (newLayers) => {
        app.layers = newLayers.map((l, idx) => ({ ...l, order: idx }));
        app.mapEngine.reorderLayers(app.layers);
        StorageService.saveLayersBatch(app.layers, app.projectId);
        if (app.collabHub) app.collabHub.notifyLayersReordered?.(app.layers);
        app.saveMetadata(true);
      },
      onLayerOpacityChange: (layerId, opacity) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (layer) {
          layer.opacity = opacity;
          app.mapEngine.setLayerOpacity(layerId, opacity);
          StorageService.saveLayer(layer, app.projectId);
          if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
          app.saveMetadata(true);
        }
      },
      onLayerRename: (layerId, newName) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (layer) {
          layer.name = newName;
          StorageService.saveLayer(layer, app.projectId);
          if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
          app.saveMetadata(true);
        }
      },
      onLayerColorChange: (layerId, newColor, previousColor = null) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (layer) {
          const oldColor = previousColor || layer.color;
          layer.color = newColor;
          app.mapEngine.setLayerColor(layerId, newColor);
          if (app.activeLayerId === layerId) {
            app.mapEngine.setActiveDrawingLayer?.(layer);
            if (app.drawingToolbar) {
              app.drawingToolbar.setActiveLayer(layer);
              const selected = AppComponentsBuilder.getSelectedFeatures(app);
              if (selected.length === 0) {
                app.drawingToolbar.setColors({ fillColor: newColor });
                app.mapEngine.setActiveDrawingStyles(app.drawingToolbar.getDrawingStyles?.() || app.drawingToolbar.getColors());
              }
            }
          }
          // Atualiza feições da camada que ainda usavam a cor antiga herdada da camada
          if (oldColor && String(oldColor).toLowerCase() !== String(newColor).toLowerCase() && Array.isArray(app.features)) {
            const oldNorm = String(oldColor).toLowerCase();
            const updatedFeats = [];
            app.features = app.features.map((f) => {
              if (!f || f.layerId !== layerId || f.locked === true) return f;
              const s = f.style || {};
              const fillMatches = !s.fillColor || String(s.fillColor).toLowerCase() === oldNorm;
              const strokeMatches = /LineString/.test(f.type) && (!s.strokeColor || String(s.strokeColor).toLowerCase() === oldNorm);
              const colorMatches = !f.color || String(f.color).toLowerCase() === oldNorm;
              if (!fillMatches && !strokeMatches && !colorMatches) return f;
              const nextStyle = { ...s };
              if (!/LineString/.test(f.type) && fillMatches && s.fillColor !== 'none' && s.fillColor !== 'transparent') {
                nextStyle.fillColor = newColor;
              }
              if (strokeMatches && s.strokeColor !== 'none' && s.strokeColor !== 'transparent') {
                nextStyle.strokeColor = newColor;
              }
              const nextFeat = {
                ...f,
                color: colorMatches ? newColor : f.color,
                style: nextStyle
              };
              updatedFeats.push(nextFeat);
              return nextFeat;
            });
            if (updatedFeats.length > 0) {
              app.mapEngine.renderFeatures(app.features, app.layers);
              if (typeof app.saveFeaturesBulk === 'function') {
                app.saveFeaturesBulk(updatedFeats);
              } else {
                StorageService.queueFeaturesBulkUpsert(updatedFeats, app.projectId);
              }
              if (app.collabHub) {
                updatedFeats.forEach(uf => app.collabHub.notifyFeatureUpdated(uf));
              }
              app.updateHUD?.();
            }
          }
          StorageService.saveLayer(layer, app.projectId);
          if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
          app.saveMetadata(true);
        }
      },
      onLayerStrokeChange: (layerId, strokeWidth, dashArray, prevStrokeWidth = null, prevDashArray = null) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (!layer) return;
        if (!app._layerStrokePending) app._layerStrokePending = new Map();
        if (!app._layerStrokePending.has(layerId)) {
          app._layerStrokePending.set(layerId, {
            prevWidth: prevStrokeWidth !== undefined && prevStrokeWidth !== null ? Number(prevStrokeWidth) : 2.5,
            prevDash: prevDashArray !== undefined && prevDashArray !== null ? String(prevDashArray) : '',
            timer: null
          });
        }
        const entry = app._layerStrokePending.get(layerId);

        if (strokeWidth !== undefined && strokeWidth !== null) {
          layer.strokeWidth = Number(strokeWidth);
        }
        if (dashArray !== undefined && dashArray !== null) {
          layer.dashArray = String(dashArray);
        }

        app.mapEngine?.setLayerStroke?.(layerId, layer.strokeWidth, layer.dashArray);
        if (app.activeLayerId === layerId) {
          app.mapEngine?.setActiveDrawingLayer?.(layer);
          if (app.drawingToolbar && AppComponentsBuilder.getSelectedFeatures(app).length === 0) {
            app.drawingToolbar.setActiveLayer?.(layer);
            if (!app.drawingToolbar._hasCustomStrokeWidth && layer.strokeWidth !== undefined && layer.strokeWidth !== null) {
              app.drawingToolbar.setColors({ strokeWidth: Number(layer.strokeWidth) });
            }
            app.mapEngine?.setActiveDrawingStyles(app.drawingToolbar.getDrawingStyles?.() || app.drawingToolbar.getColors());
          }
        }

        const commitStroke = () => {
          const snapshot = app._layerStrokePending.get(layerId);
          app._layerStrokePending.delete(layerId);
          if (!snapshot) return;

          const newW = layer.strokeWidth !== undefined && layer.strokeWidth !== null ? Number(layer.strokeWidth) : 2.5;
          const newD = layer.dashArray !== undefined && layer.dashArray !== null ? String(layer.dashArray) : '';
          const oldW = snapshot.prevWidth;
          const oldD = snapshot.prevDash;
          const widthChanged = Math.abs(newW - oldW) > 1e-4;
          const dashChanged = newD !== oldD;

          if ((widthChanged || dashChanged) && Array.isArray(app.features)) {
            const updatedFeats = [];
            app.features = app.features.map((f) => {
              if (!f || f.layerId !== layerId || f.locked === true) return f;
              const s = f.style || {};
              const curW = s.strokeWidth !== undefined && s.strokeWidth !== null ? Number(s.strokeWidth) : oldW;
              const curD = s.strokeDashArray !== undefined && s.strokeDashArray !== null ? String(s.strokeDashArray) : oldD;
              const matchW = widthChanged && Math.abs(curW - oldW) < 1e-4;
              const matchD = dashChanged && curD === oldD;
              if (!matchW && !matchD) return f;
              const nextStyle = { ...s };
              if (matchW) nextStyle.strokeWidth = newW;
              if (matchD) nextStyle.strokeDashArray = newD;
              const nextFeat = { ...f, style: nextStyle };
              updatedFeats.push(nextFeat);
              return nextFeat;
            });
            if (updatedFeats.length > 0) {
              app.mapEngine?.renderFeatures(app.features, app.layers);
              if (typeof app.saveFeaturesBulk === 'function') {
                app.saveFeaturesBulk(updatedFeats);
              } else {
                StorageService.queueFeaturesBulkUpsert(updatedFeats, app.projectId);
              }
              if (app.collabHub) {
                updatedFeats.forEach(uf => app.collabHub.notifyFeatureUpdated(uf));
              }
              app.updateHUD?.();
            }
          }
          StorageService.saveLayer(layer, app.projectId);
          if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
          app.saveMetadata(true);
        };

        if (entry.timer) clearTimeout(entry.timer);
        // Mudança discreta de tracejado ou ambiente sem timer: grava com pequeno coalescimento para suavizar drag do slider
        entry.timer = setTimeout(commitStroke, 180);
      },
      onLayerReparent: (layerId, novoParentId) => {
        const layer = app.layers.find(l => l.id === layerId);
        if (!layer) return;
        layer.parentId = novoParentId || null;
        if (novoParentId && app.layerPanel?.expandedLayers) {
          app.layerPanel.expandedLayers.add(novoParentId);
        }
        app.mapEngine?.reorderLayers?.(app.layers);
        StorageService.saveLayer(layer, app.projectId);
        if (app.collabHub) app.collabHub.notifyLayerUpdated(layer);
        if (app.newFeatureModal) app.newFeatureModal.updateLayers?.(app.layers);
        app.saveMetadata(true);
      },
      onLayerLockToggle: (layerId, isLocked) => FeatureSyncController.toggleLayerLock(app, layerId, isLocked),
      onLayerDelete: (layerId) => ProjectActionsController.deleteLayer(app, layerId),
      onLayerFit: (layerId) => app.mapEngine.fitLayer(layerId),
      onAddLayer: (opts) => ProjectActionsController.openNewLayerModal(app, opts || {}),
      onAddLayerGroup: (opts) => ProjectActionsController.openNewLayerModal(app, { ...(opts || {}), isGroup: true }),
      onFeatureToggle: (featureId, isVisible) => {
        const idx = app.features.findIndex(f => f.id === featureId);
        if (idx >= 0) {
          const updated = { ...app.features[idx], visible: isVisible };
          app.features[idx] = updated;
          app.mapEngine.updateFeature(updated, app.layers);
          // O olhinho é só deste operador: grava local, sem nuvem nem aviso aos outros
          FeatureVisibility.record(app.projectId, updated);
        }
      },
      onFeatureSelect: (feature) => {
        if (!feature) {
          if (app.mapEngine) app.mapEngine.clearSelection();
          return;
        }
        if (app.mapEngine) app.mapEngine.selectFeature(feature.id);
        if (app.attributeTable) app.attributeTable.selectFeature(feature.id);
      },
      onFeaturesSelect: (features) => {
        const ids = (features || []).map(f => f.id);
        if (app.mapEngine) app.mapEngine.selectFeatures(ids);
        if (features && features.length > 0 && app.attributeTable) {
          app.attributeTable.selectFeature(features[0].id);
        }
      },
      onFeaturesReorder: (newFeatures) => {
        app.features = [...newFeatures];
        app.refreshMapAndTable();
      },
      onFeatureLockToggle: (featureId, isLocked) => {
        const idx = app.features.findIndex(f => f.id === featureId);
        if (idx >= 0) {
          app.pushHistory?.(`${isLocked ? 'Bloquear' : 'Desbloquear'} "${app.features[idx].name || featureId}"`);
          const updated = { ...app.features[idx], locked: isLocked };
          app.features[idx] = updated;
          if (app.collabHub) app.collabHub.notifyFeatureUpdated(updated);
          app.saveFeature(updated);
          app.updateHUD?.();
        }
      },
      // Bloco (linha do painel de camadas): bloqueia mestre e membros num único passo de histórico
      onFeaturesLockToggle: (featureIds, isLocked) => {
        const want = new Set(featureIds || []);
        const changed = [];
        app.features = app.features.map(f => {
          if (!want.has(f.id) || f.locked === isLocked) return f;
          const updated = { ...f, locked: isLocked };
          changed.push(updated);
          return updated;
        });
        if (changed.length === 0) return;
        app.pushHistory?.(`${isLocked ? 'Bloquear' : 'Desbloquear'} bloco (${changed.length} itens)`);
        changed.forEach(f => app.mapEngine?.updateFeature?.(f, app.layers)); // o kit passa a saber do bloqueio
        if (app.collabHub) changed.forEach(f => app.collabHub.notifyFeatureUpdated(f));
        if (typeof app.saveFeaturesBulk === 'function') app.saveFeaturesBulk(changed);
        else changed.forEach(f => app.saveFeature(f));
        app.updateHUD?.();
      },
      onBulkUpdate: (updatedFeatures) => {
        app.pushHistory(`Modificação coletiva (${updatedFeatures.length} itens)`);
        const updateMap = new Map(updatedFeatures.map(f => [f.id, f]));
        app.features = app.features.map(f => updateMap.get(f.id) || f);
        app.refreshMapAndTable();
        if (typeof app.saveFeaturesBulk === 'function') {
          app.saveFeaturesBulk(updatedFeatures);
        } else {
          StorageService.queueFeaturesBulkUpsert(updatedFeatures);
          app.saveMetadata(false);
        }
        if (app.collabHub) {
          updatedFeatures.forEach(f => app.collabHub.notifyFeatureUpdated(f));
          FeatureSyncController.recordAudit(app, `Modificação coletiva (${updatedFeatures.length} feições)`, 'Lote');
        }
        UIToast.notificar({ tipo: 'sucesso', titulo: 'Modificação Coletiva', mensagem: `${updatedFeatures.length} feições atualizadas com sucesso.`, duracao: 2500 });
      },
      onBulkDelete: (requestedIds) => {
        // Feições bloqueadas ficam de fora da exclusão em lote
        const lockedIds = requestedIds.filter(id => FeatureSyncController.isFeatureLocked(app, id));
        const lockedSet = new Set(lockedIds);
        const memberRefused = new Set(UrbanParametricSync.refusedMemberDeletions(app.features, requestedIds.filter(id => !lockedSet.has(id))));
        const featureIds = requestedIds.filter(id => !lockedSet.has(id) && !memberRefused.has(id));
        if (memberRefused.size > 0) {
          UIToast.notificar({ tipo: 'alerta', titulo: 'Parte de um bloco', mensagem: `${memberRefused.size} feição(ões) derivada(s) de bloco não saem sozinhas; exclua o bloco inteiro.`, duracao: 4000 });
        }
        if (lockedIds.length > 0) {
          FeatureSyncController.notifyLocked(`${lockedIds.length} feição(ões) selecionada(s)`);
        }
        if (featureIds.length === 0) return;
        // Mestres urbanos levam junto seus membros derivados
        featureIds.splice(0, featureIds.length, ...UrbanParametricSync.expandDeletion(app.features, featureIds));
        const idSet = new Set(featureIds);
        app.pushHistory(`Exclusão coletiva (${featureIds.length} itens)`);
        const streetGone = RoadNetworkController.touchesStreets(app.features.filter(f => idSet.has(f.id)));
        app.features = app.features.filter(f => !idSet.has(f.id));
        if (streetGone) RoadNetworkController.schedule(app);
        app.refreshMapAndTable();
        if (typeof app.removeFeaturesBulk === 'function') {
          app.removeFeaturesBulk(featureIds);
        } else {
          StorageService.queueFeaturesBulkDelete(featureIds);
          app.saveMetadata(false);
        }
        if (app.collabHub) {
          featureIds.forEach(id => app.collabHub.notifyFeatureDeleted(id));
          FeatureSyncController.recordAudit(app, `Excluiu ${featureIds.length} feições em lote`, 'Lote');
        }
        featureIds.forEach(id => app.layerPanel && app.layerPanel.handleSelectedFeatureRemoved?.(id));
        notifyUndoable(app, { titulo: 'Exclusão Coletiva', mensagem: `${featureIds.length} feições removidas.` });
      },
      onBasemapChange: (basemapName) => {
        app.currentBasemap = basemapName;
        app.mapEngine.setBaseLayer(basemapName);
        app.saveMetadata();
      },
      onAddFeature: (rawFeat) => FeatureSyncController.createFeature(app, rawFeat),
      onDeleteFeature: (featureId) => FeatureSyncController.deleteFeature(app, featureId),
      onFeatureUpdate: (updatedFeature) => FeatureSyncController.updateFeature(app, updatedFeature),
      onFeatureCreate: (newFeature) => FeatureSyncController.createFeature(app, newFeature),
      onFitFeature: (featureId) => app.mapEngine.zoomToFeature(featureId),
      onFitFeatures: (featureIds) => app.mapEngine.zoomToFeatures((featureIds || []).map(id => app.features.find(f => f.id === id)).filter(Boolean)),
      onStartVertexEdit: (feature) => {
        app.mapEngine.startVertexEditing(feature, (updated) => FeatureSyncController.updateFeature(app, updated));
      },
      onStopVertexEdit: () => app.mapEngine.stopVertexEditing(),
      onSendMessage: (text) => {
        const msg = app.collabHub.sendChatMessage(text);
        if (!Array.isArray(app.chatMessages)) app.chatMessages = [];
        if (!app.chatMessages.some(m => m && m.id === msg.id)) {
          app.chatMessages.push(msg);
        }
        app.layerPanel.addChatMessage(msg);
        StorageService.saveChatMessages(app.chatMessages, app.projectId);
        StorageService.sendChatToCloud(msg, app.projectId);
      }
    });
    app.layerPanel.render(document.getElementById('layer-panel-mount'));

    // Conexão do Seletor Flutuante de Mapa Base
    const seletorMapaBase = document.getElementById('cm-seletor-mapa-base');
    if (seletorMapaBase) {
      // Catálogo único: o seletor mostra exatamente os mapas que o motor sabe desenhar
      seletorMapaBase.definirMapasBase?.(BasemapCatalog.selectorItems());
      if (app.currentBasemap) seletorMapaBase.mapaBaseAtivo = BasemapCatalog.normalize(app.currentBasemap);
      seletorMapaBase.addEventListener('ui-mapa-base-alterado', (e) => {
        const novoBasemap = e.detail?.mapaBaseId;
        if (novoBasemap && app.currentBasemap !== novoBasemap) {
          app.currentBasemap = novoBasemap;
          app.mapEngine.setBaseLayer(novoBasemap);
          app.saveMetadata();
        }
      });
    }

    app.attributeTable = new AttributeTable({
      layers: app.layers,
      features: app.features,
      onCollapseChange: () => app.syncRibbon?.(),
      onSelect: (featureId) => {
        const feat = app.features.find(f => f.id === featureId);
        if (feat) {
          // Só traz para a vista se estiver fora dela; o zoom é pedido pelo botão "Enquadrar"
          app.mapEngine.revealFeature(featureId);
          app.mapEngine.selectFeature(featureId);
          app.layerPanel.setSelectedFeature(feat, false);
        }
      },
      onDelete: (featureId) => FeatureSyncController.deleteFeature(app, featureId)
    });
    app.attributeTable.render(document.getElementById('attribute-table-mount'));

    AppModalsBuilder.initModals(app);

    app.contextMenu = new ContextMenu(app);

    app.selectionHUD = new SelectionHUD({
      container: document.querySelector('.cm-workspace') || document.body,
      onInspect: (feature) => {
        if (app.layerPanel) {
          app.layerPanel.setSelectedFeature(feature, true);
          app.layerPanel.setSidebarCollapsed(false);
        }
      },
      onOpenPopup: (feature) => {
        if (!feature || !app.mapEngine) return;
        app.mapEngine.openFeaturePopup(feature.id);
      },
      onEditVertices: (feature) => {
        app.mapEngine.startVertexEditing(feature, (updated) => {
          FeatureSyncController.updateFeature(app, updated);
        });
      },
      onZoom: (features) => {
        if (!features || features.length === 0) return;
        if (app.mapEngine) app.mapEngine.zoomToFeatures(features);
      },
      onOpenTable: (features) => {
        if (app.attributeTable) {
          if (app.attributeTable.isCollapsed) {
            app.attributeTable.toggleCollapse();
          }
          if (features.length > 0) {
            app.attributeTable.selectFeature(features[0].id);
          }
        }
      },
      onDelete: (features) => {
        if (!features || features.length === 0) return;
        if (features.length === 1) {
          app.deleteFeature(features[0].id);
        } else {
          const ids = features.map(f => f.id);
          app.layerPanel?.onBulkDelete?.(ids);
        }
      },
      onMoveToLayer: (features, layerId, opts) => {
        app.batchActions?.moveToLayer(features.map(f => f.id), layerId, opts);
      },
      onStyle: (hudFeatures, anchorEl) => {
        SelectionStyleController.openStylePicker(app, hudFeatures, anchorEl);
      },
      // Duplicar, copiar, bloquear, buffer…: mesmos comandos da aba Modificar
      onAction: (id, ctx) => {
        ModifyActionsController.run(app, id, ctx);
        // Bloquear, ocultar, simplificar… alteram as feições: o HUD relê as versões atuais
        const fresh = ModifyActionsController.getSelection(app);
        if (fresh.length > 0) app.selectionHUD.update(fresh, app.layers);
      },
      onClear: () => {
        if (app.mapEngine) app.mapEngine.clearSelection();
        if (app.layerPanel) {
          app.layerPanel.selectedFeatureIds.clear();
          app.layerPanel.selectedFeature = null;
          app.layerPanel.updateContent();
        }
      }
    });

    app.measureHUD = new MeasureHUD({
      container: document.querySelector('.cm-workspace') || document.body,
      onModeChange: (mode) => {
        app.mapEngine?.clearMeasurement();
        app.setDrawingTool?.(mode === 'area' ? 'measure-area' : 'measure');
      },
      onClear: () => {
        app.mapEngine?.clearMeasurement();
      },
      onClose: () => {
        app.mapEngine?.clearMeasurement();
        app.setDrawingTool?.('select');
      },
      onSaveAsFeature: (m) => {
        if (!m || !Array.isArray(m.coords) || m.coords.length < 2) return;
        const isArea = m.mode === 'area' && m.coords.length >= 3;
        const distText = m.lengthM >= 1000
          ? `${(m.lengthM / 1000).toFixed(2)} km`
          : `${m.lengthM.toFixed(1)} m`;
        const areaText = m.areaM2 > 0 ? `${(m.areaM2 / 10000).toFixed(2)} ha` : '';
        const segText = (m.segments || [])
          .map((s, i) => `T${i + 1}: ${s.distance >= 1000 ? `${(s.distance / 1000).toFixed(2)} km` : `${s.distance.toFixed(1)} m`}`)
          .join(', ');

        app.mapEngine?.clearMeasurement();
        app.setDrawingTool?.('select');

        FeatureSyncController.handleDrawingCompleted(app, {
          type: isArea ? 'Polygon' : 'LineString',
          coordinates: isArea ? [m.coords] : m.coords,
          name: isArea ? `Área Medida (${areaText || distText})` : `Medição (${distText})`,
          category: 'Medição & Cotas',
          layerId: app.activeLayerId || app.layers?.[0]?.id || 'layer-topografia',
          color: '#f59e0b',
          properties: {
            'Extensão Total': distText,
            'Vértices': m.coords.length,
            ...(segText ? { 'Trechos': segText } : {}),
            ...(m.areaM2 > 0 ? { 'Área Delimitada': areaText, 'Área (m²)': `${m.areaM2.toFixed(1)} m²` } : {})
          },
          style: {
            strokeColor: '#f59e0b',
            fillColor: isArea ? '#f59e0b' : 'none',
            fillOpacity: isArea ? 0.2 : 0,
            strokeWidth: 3,
            strokeDashArray: '6, 4',
            showLabel: true,
            labelField: isArea ? 'area' : 'extensao'
          }
        });
      }
    });

    // Ações em lote compartilhadas por Busca Avançada, HUD de seleção e menu de contexto
    app.batchActions = AppComponentsBuilder.buildAdvancedSearchActions(app);
    app.advancedSearch = new AdvancedSearchPanel({
      getApp: () => app,
      actions: app.batchActions
    });
    // Parâmetros do elemento urbano selecionado, exibidos e editados na aba Inspeção
    app.urbanInspector = {
      selection: (feat) => UrbanParametricSync.selectionInfo(app, [feat]),
      apply: (groupId, path, value) => UrbanToolController.applyProperty(app, groupId, path, value),
      reverse: (groupId) => UrbanToolController.reverseStreet(app, groupId),
      readOnly: () => UrbanToolController.isReadOnly(),
      creationCategories: () => app.urbanParams.buildCategories({ activeMode: app._urbanMode || null, readOnly: UrbanToolController.isReadOnly() }),
      editCreation: (key, value) => app.urbanParams.edit(key, value),
      network: () => UrbanToolController.networkState(app),
      setNetwork: (key, value) => UrbanToolController.handleAction(app, 'set-network', { netKey: key, netValue: value }),
      setCorner: (key, value) => UrbanToolController.setCornerParam(app, key, value),
      networkAction: (name) => UrbanToolController.handleAction(app, { adjust: 'adjust-corner', clear: 'clear-corners', rebuild: 'rebuild-network', freeze: 'freeze-network' }[name], {})
    };
    app.urbanParams = new UrbanCreationParams();

    ShortcutsController.bindGlobalShortcuts(app);
    app.syncRibbon?.();
  }

  /** Ações da Busca Avançada: ligam o painel à seleção, ao mapa e às ações em lote. */
  static buildAdvancedSearchActions(app) {
    const toast = (tipo, titulo, mensagem, acao) => UIToast.notificar({ tipo, titulo, mensagem, duracao: 4500, ...(acao ? { acao } : {}) });

    /** Resume o lote em um toast; quando algo mudou, oferece Desfazer (um passo de histórico). */
    const report = (titulo, res, verb = 'alteradas') => {
      if (!res) return res;
      res.reported = true;
      if (res.error) { toast('erro', titulo, res.error); return res; }
      if (res.changed === 0) {
        toast('alerta', titulo, `Nada alterado. ${BatchActions.describe(res, verb)}.`);
        return res;
      }
      const t = toast('sucesso', titulo, `${BatchActions.describe(res, verb)}.`, {
        rotulo: 'Desfazer',
        tipo: 'primario',
        onClick: () => {
          ShortcutsController.undo(app);
          try { t?.fechar?.(); } catch (_) { /* já fechado */ }
        }
      });
      return res;
    };

    return {
      select: (ids, mode = 'replace', { silent = false } = {}) => {
        // Trava de segurança: selecionar dezenas de milhares de feições de uma vez congela a página.
        // Recusa antes de qualquer trabalho pesado e orienta a refinar a busca (as ações em lote
        // — mover, pintar, bloquear, ocultar, excluir — não dependem da seleção e seguem liberadas).
        if (mode !== 'subtract' && ids.length > MAX_SELECTION) {
          toast('alerta', 'Seleção muito grande',
            `${ids.length.toLocaleString('pt-BR')} feições passam do limite de ${MAX_SELECTION.toLocaleString('pt-BR')} para selecionar de uma vez. Refine a busca ou use as ações em lote direto nos resultados.`);
          return;
        }
        const current = new Set(AppComponentsBuilder.getSelectedFeatures(app).map(f => f.id));
        const idSet = new Set(ids);
        let final;
        if (mode === 'add') final = new Set([...current, ...idSet]);
        else if (mode === 'subtract') final = new Set([...current].filter(id => !idSet.has(id)));
        else final = idSet;
        const list = [...final];
        app.mapEngine?.selectFeatures(list);
        const byId = new Map(app.features.map(f => [f.id, f]));
        app.layerPanel?.setSelectedFeatures(list.map(id => byId.get(id)).filter(Boolean), false);
        if (!silent) toast('info', 'Busca avançada', `${list.length} feição(ões) selecionada(s).`);
      },
      showInTable: (ids) => {
        const table = app.attributeTable;
        if (!table) return;
        table.setExternalFilter(ids, 'Busca avançada');
        if (table.isCollapsed) table.toggleCollapse();
      },
      zoom: (ids) => {
        const set = new Set(ids);
        const feats = app.features.filter(f => set.has(f.id));
        if (feats.length > 0) app.mapEngine?.zoomToFeatures(feats);
      },
      // Ctrl+C: copia a seleção. Ctrl+V: cola na camada ativa e seleciona as novas feições
      copySelection: () => {
        const ids = AppComponentsBuilder.getSelectedFeatures(app).map(f => f.id);
        if (ids.length === 0) return 0;
        const n = BatchActions.copy(app, ids);
        toast('info', 'Copiar', `${n} feição(ões) copiada(s). Ctrl+V cola na camada ativa.`);
        return n;
      },
      pasteToActiveLayer: () => {
        if (BatchActions.clipboardSize() === 0) return null;
        const layerId = app.layers.some(l => l.id === app.activeLayerId) ? app.activeLayerId : app.layers[0]?.id;
        const res = report('Colar', BatchActions.paste(app, layerId), 'coladas');
        if (res?.ids?.length) {
          app.mapEngine?.selectFeatures(res.ids);
          const byId = new Map(app.features.map(f => [f.id, f]));
          app.layerPanel?.setSelectedFeatures(res.ids.map(id => byId.get(id)).filter(Boolean), false);
        }
        return res;
      },
      moveToLayer: (ids, layerId, opts) => report('Mover para camada', BatchActions.moveToLayer(app, ids, layerId, opts), 'movidas'),
      applyColors: (ids, colors) => report('Aplicar cores', BatchActions.applyColors(app, ids, colors), 'coloridas'),
      invertColors: (ids) => report('Inverter cores', BatchActions.invertColors(app, ids), 'invertidas'),
      simplify: (ids) => report('Simplificar geometria', BatchActions.simplify(app, ids), 'simplificadas'),
      setLocked: (ids, locked) => report(locked ? 'Bloquear' : 'Desbloquear', BatchActions.setLocked(app, ids, locked)),
      setVisible: (ids, visible) => report(visible ? 'Mostrar' : 'Ocultar', BatchActions.setVisible(app, ids, visible)),
      // Reaproveita a exclusão coletiva do painel de camadas (ignora bloqueadas e oferece Desfazer)
      remove: (ids) => app.layerPanel?.onBulkDelete?.(ids)
    };
  }
}
