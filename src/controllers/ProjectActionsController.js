/* ==========================================================================
   ConecteMapas - ProjectActionsController
   Responsabilidade Única: Ações de I/O de Projeto (Exportação, Importação,
   Gerenciamento de Camadas, Modelos de Projeto e Geolocalização).
   ========================================================================== */

import { GeoFormats } from '../services/GeoFormats.js';
import { normalizeFeature, DEFAULT_LAYERS } from '../services/MockData.js';
import { MapImageExporter } from '../services/MapImageExporter.js';
import { StorageService } from '../services/StorageService.js';
import { ProjectLifecycle } from '../services/Storage/ProjectLifecycle.js';
import { AccessManager } from '../services/Storage/AccessManager.js';
import { LocalStore } from '../services/Storage/LocalStore.js';
import { CLOUD_ENABLED, CLOUD_API_URL, cloudFetch } from '../services/Storage/StorageConstants.js';
import { AppBootstrapSync } from '../bootstrap/AppBootstrapSync.js';
import { FeatureSyncController } from './FeatureSyncController.js';
import { UIToast } from '@thibezer/ui-components-kit';

export class ProjectActionsController {
  static async handleExport(app, format, options = {}) {
    try {
      if (format === 'png' || format === 'image') {
        await MapImageExporter.exportMapToPNG(app, options);
        return;
      }

      let content = '';
      let mimeType = 'text/plain';
      let fileName = `${app.projectName.toLowerCase().replace(/\s+/g, '_')}.${format}`;
      let blob = null;

      if (format === 'shapefile' || format === 'shp') {
        blob = await GeoFormats.toShapefileZip(app.features, app.projectName.toLowerCase().replace(/\s+/g, '_'));
        fileName = `${app.projectName.toLowerCase().replace(/\s+/g, '_')}_shapefile.zip`;
      } else if (format === 'geojson') {
        content = GeoFormats.toGeoJSON(app.features, app.projectName);
        mimeType = 'application/geo+json';
        blob = new Blob([content], { type: mimeType });
      } else if (format === 'kml') {
        content = GeoFormats.toKML(app.features, app.projectName);
        mimeType = 'application/vnd.google-earth.kml+xml';
        blob = new Blob([content], { type: mimeType });
      } else if (format === 'gpx') {
        content = GeoFormats.toGPX(app.features, app.projectName);
        mimeType = 'application/gpx+xml';
        blob = new Blob([content], { type: mimeType });
      } else if (format === 'csv') {
        content = GeoFormats.toCSV(app.features);
        mimeType = 'text/csv';
        blob = new Blob([content], { type: mimeType });
      }

      if (!blob) return;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);

      UIToast.notificar({
        tipo: 'sucesso',
        titulo: 'Exportação Concluída',
        mensagem: `Arquivo ${fileName} baixado com sucesso!`,
        duracao: 4000
      });
    } catch (err) {
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Falha na Exportação',
        mensagem: err.message,
        duracao: 4000
      });
    }
  }

  static async handleExportImage(app, options = {}) {
    return MapImageExporter.exportMapToPNG(app, options);
  }

  static async handleImport(app, content, fileName, options = {}) {
    try {
      const parsed = await GeoFormats.parseUploadedFile(content, fileName, options);

      // Se o arquivo tiver camadas (como AutoCAD DWG/DXF), integra ao projeto
      if (Array.isArray(parsed.layers) && parsed.layers.length > 0) {
        let addedLayersCount = 0;
        parsed.layers.forEach(cadLayer => {
          if (!app.layers.some(l => l.id === cadLayer.id)) {
            app.layers.push(cadLayer);
            addedLayersCount++;
          }
        });

        if (addedLayersCount > 0) {
          app.saveMetadata(false);
          if (app.layerPanel) {
            app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
          }
          if (app.newFeatureModal) {
            app.newFeatureModal.updateLayers(app.layers);
          }
        }
      }

      if (parsed.features && parsed.features.length > 0) {
        // Pipeline consolidado em lote via Web Worker (P1)
        const normalized = await FeatureSyncController.createFeaturesBatchAsync(app, parsed.features, {
          sourceDescription: `Importação de "${fileName}"`
        });

        let metaMsg = `${normalized.length} feições importadas com sucesso.`;
        if (parsed.metadata) {
          const m = parsed.metadata;
          metaMsg = `${normalized.length} feições do Shapefile "${m.baseName}" importadas. Projeção: ${m.projection} | Codificação: ${m.encoding.toUpperCase()}`;
          if (m.skipped > 0) metaMsg += ` | ${m.skipped} geometria(s) ignorada(s) por coordenadas inválidas`;
        } else if (parsed.isDwg || fileName.toLowerCase().endsWith('.dwg') || fileName.toLowerCase().endsWith('.dxf')) {
          const cadVer = parsed.version?.versionName || 'AutoCAD CAD';
          const layerTotal = parsed.layers?.length || 1;
          const projLabels = {
            'EPSG:31981': 'SIRGAS 2000 / UTM 21S',
            'EPSG:31982': 'SIRGAS 2000 / UTM 22S',
            'EPSG:31983': 'SIRGAS 2000 / UTM 23S',
            'EPSG:31984': 'SIRGAS 2000 / UTM 24S',
            'EPSG:31985': 'SIRGAS 2000 / UTM 25S',
            'EPSG:29192': 'SAD69 / UTM 22S',
            'EPSG:29193': 'SAD69 / UTM 23S',
            'EPSG:4326': 'Geográficas (WGS84)'
          };
          const projCode = options?.sourceProjection || 'EPSG:31983';
          const projLabel = projLabels[projCode] || projCode;
          metaMsg = `${normalized.length} entidades do ${cadVer} importadas em ${layerTotal} camada(s) (${projLabel}).`;
        }

        UIToast.notificar({
          tipo: 'sucesso',
          titulo: 'Importação Concluída',
          mensagem: metaMsg,
          duracao: 5000
        });

        if (normalized.length > 0 && normalized[0].id && app.mapEngine.autoZoomEnabled !== false) {
          app.mapEngine.zoomToFeature(normalized[0].id);
        }

        // Sincroniza lote importado via fila de deltas (evita reenviar o projeto inteiro via save_all)
        StorageService.commitDeltasDebounced(200, app.projectId);
        app.saveMetadata?.(true);

        app.importExportModal?.close();
      } else {
        UIToast.notificar({
          tipo: 'alerta',
          titulo: 'Nenhuma Feição Encontrada',
          mensagem: 'O arquivo não continha geometrias válidas.',
          duracao: 3000
        });
      }
    } catch (e) {
      console.error('Erro na importação:', e);
      UIToast.notificar({
        tipo: 'erro',
        titulo: 'Falha na Importação',
        mensagem: e.message || 'Não foi possível ler o arquivo fornecido.',
        duracao: 5000
      });
    }
  }

  static openNewLayerModal(app, options = {}) {
    const parentId = options?.parentId || null;
    const isGroup = Boolean(options?.isGroup);
    if (app.newLayerModal) {
      const parentLayer = parentId ? app.layers.find(l => l.id === parentId) : null;
      const defaultName = isGroup
        ? `Grupo ${app.layers.filter(l => l.isGroup).length + 1}`
        : `Nova Camada ${app.layers.length + 1}`;
      app.newLayerModal.open(defaultName, {
        parentId,
        isGroup,
        parentName: parentLayer?.name || ''
      });
    } else {
      this.addNewLayer(app, { parentId, isGroup });
    }
  }

  static createLayer(app, { name, color, parentId = null, isGroup = false, strokeWidth, dashArray } = {}) {
    if (!name) return;

    const newLayer = {
      id: (isGroup ? 'group-' : 'layer-') + Date.now(),
      name,
      color: color || '#00E08A',
      visible: true,
      opacity: 1,
      locked: false,
      order: app.layers.length,
      ...(parentId ? { parentId } : {}),
      ...(isGroup ? { isGroup: true } : {}),
      ...(strokeWidth !== undefined && strokeWidth !== null ? { strokeWidth: Number(strokeWidth) } : {}),
      ...(dashArray !== undefined && dashArray !== null ? { dashArray: String(dashArray) } : {})
    };

    if (parentId && app.layerPanel?.expandedLayers) {
      app.layerPanel.expandedLayers.add(parentId);
    }

    app.layers.push(newLayer);
    StorageService.saveLayer(newLayer, app.projectId);
    if (app.collabHub) {
      app.collabHub.notifyLayerCreated(newLayer);
      FeatureSyncController.recordAudit(
        app,
        isGroup ? `Criou grupo "${newLayer.name}"` : `Criou camada "${newLayer.name}"`,
        newLayer.id
      );
    }
    if (app.layerPanel) {
      app.layerPanel.updateLayers(app.getLayersWithCounts(), app.features);
    }
    if (app.newFeatureModal) {
      app.newFeatureModal.updateLayers(app.layers);
    }
    if (app.attributeTable) {
      app.attributeTable.updateData(app.features, app.layers);
    }
    app.saveMetadata(true);
    // Enfileira imediatamente na nuvem para que a camada exista no MySQL antes de qualquer feição criada nela
    StorageService.syncMetadataToCloud({
      id: app.projectId,
      name: app.projectName,
      basemap: app.currentBasemap,
      layers: app.layers,
      featureCount: app.features.length
    });

    if (!isGroup && typeof app.setActiveLayer === 'function') {
      app.setActiveLayer(newLayer.id);
    }

    return newLayer;
  }

  static addNewLayer(app, options = {}) {
    const isGroup = Boolean(options?.isGroup);
    const parentId = options?.parentId || null;
    const label = isGroup ? 'Nome do novo grupo:' : 'Nome da nova camada:';
    const fallback = isGroup
      ? 'Novo Grupo ' + (app.layers.filter(l => l.isGroup).length + 1)
      : 'Nova Camada ' + (app.layers.length + 1);
    const name = prompt(label, fallback);
    if (!name) return;

    const colors = ['#00E08A', '#38bdf8', '#f59e0b', '#ec4899', '#8b5cf6', '#ef4444'];
    const color = colors[app.layers.length % colors.length];

    return this.createLayer(app, { name, color, parentId, isGroup });
  }


  static deleteLayer(app, layerId) {
    const layer = app.layers.find(l => l.id === layerId);
    const nonGroupLayers = app.layers.filter(l => !l.isGroup);
    if (app.layers.length <= 1 || (layer && !layer.isGroup && nonGroupLayers.length <= 1)) {
      UIToast.notificar({ tipo: 'alerta', titulo: 'Aviso', mensagem: 'O projeto deve conter pelo menos uma camada ativa.' });
      return;
    }
    const layerName = layer ? layer.name : layerId;
    const remainingLayer = app.layers.find(l => l.id !== layerId && !l.isGroup) || app.layers.find(l => l.id !== layerId);

    app.pushHistory?.(`Excluir camada "${layerName}"`);

    const movedFeatures = [];
    app.features = app.features.map(f => {
      if (f.layerId === layerId) {
        const updated = { ...f, layerId: remainingLayer.id };
        movedFeatures.push(updated);
        return updated;
      }
      return f;
    });

    // Subcamadas filhas sobem um nível para não ficarem órfãs apontando para pai excluído
    const promotedChildren = [];
    const nextParentId = layer?.parentId ?? null;
    app.layers.forEach(l => {
      if (l && l.id !== layerId && l.parentId === layerId) {
        l.parentId = nextParentId;
        promotedChildren.push(l);
      }
    });
    promotedChildren.forEach(child => {
      StorageService.saveLayer(child, app.projectId);
      app.collabHub?.notifyLayerUpdated?.(child);
    });

    StorageService.deleteLayer(layerId, remainingLayer.id, app.projectId);
    StorageService.deleteLayerInCloud(layerId, app.projectId);
    if (app.collabHub) {
      app.collabHub.notifyLayerDeleted(layerId, remainingLayer.id);
      FeatureSyncController.recordAudit(app, `Excluiu camada "${layerName}"`, layerId);
    }
    if (movedFeatures.length > 0) {
      if (typeof app.saveFeaturesBulk === 'function') {
        app.saveFeaturesBulk(movedFeatures);
      } else {
        StorageService.queueFeaturesBulkUpsert(movedFeatures, app.projectId);
      }
      app.collabHub?.notifyFeaturesBatchUpdated?.(movedFeatures);
    }

    app.layers = app.layers.filter(l => l.id !== layerId);

    if (app.activeLayerId === layerId && typeof app.setActiveLayer === 'function') {
      app.setActiveLayer(remainingLayer.id);
    }

    app.refreshMapAndTable();
    if (app.newFeatureModal) app.newFeatureModal.updateLayers(app.layers);
    app.saveMetadata(false);

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Camada Excluída',
      mensagem: `Camada "${layerName}" removida. Feições movidas para "${remainingLayer.name}".`,
      duracao: 3000
    });
  }

  /** Cria um projeto e o abre: camadas padrão, no enquadramento atual do mapa. O aberto não muda. */
  static async createProject(app, { name, claim = false }) {
    const map = app.mapEngine && app.mapEngine.map;
    const { id } = await ProjectLifecycle.createProject({
      name,
      claim,
      layers: DEFAULT_LAYERS,
      center: map ? [map.getCenter().lat, map.getCenter().lng] : null,
      zoom: map ? map.getZoom() : null
    });
    window.location.assign(AccessManager.buildShareUrl(id));
    return id;
  }

  /** Exclui o projeto aberto (nuvem + cópia local) e abre outro. */
  static async deleteCurrentProject(app) {
    const deletedName = app.projectName;
    app._deletingProject = true;
    try {
      await ProjectLifecycle.deleteProject(app.projectId, { beforePurge: () => app.closeProject() });
    } catch (err) {
      app._deletingProject = false;
      throw err;
    }
    const next = await ProjectLifecycle.pickFallbackProject(app.projectId);
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Projeto excluído',
      mensagem: `"${deletedName}" foi excluído. Abrindo outro projeto...`,
      duracao: 4000
    });
    window.location.assign(AccessManager.buildShareUrl(next));
    return next;
  }

  /** Renomeia o projeto aberto ou outro projeto da lista sem recarregar a página. */
  static async renameProject(app, projectId, newName) {
    const cleanName = ProjectLifecycle.normalizeName(newName);
    if (!cleanName) throw new Error('Informe um nome válido para o projeto.');

    if (projectId === app.projectId) {
      AppBootstrapSync.showProjectName(app, cleanName);
      app.saveMetadata(true);
    } else {
      const existing = LocalStore.listProjects().find(p => p && p.id === projectId) || { id: projectId };
      LocalStore.updateProjectsIndex({
        ...existing,
        id: projectId,
        name: cleanName,
        updatedAt: new Date().toISOString()
      });
      if (CLOUD_ENABLED) {
        const res = await cloudFetch(`${CLOUD_API_URL}?action=save_metadata`, {
          method: 'POST',
          headers: AccessManager.headers(projectId, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id: projectId, name: cleanName })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      }
    }

    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Projeto renomeado',
      mensagem: `Renomeado para "${cleanName}".`,
      duracao: 2500
    });
    return cleanName;
  }

  /** Exclui qualquer projeto: se for o aberto usa deleteCurrentProject; caso contrário exclui sem recarregar. */
  static async deleteProjectById(app, projectId) {
    if (projectId === app.projectId) {
      return this.deleteCurrentProject(app);
    }
    await ProjectLifecycle.deleteProject(projectId);
    UIToast.notificar({
      tipo: 'sucesso',
      titulo: 'Projeto excluído',
      mensagem: 'O projeto foi excluído permanentemente.',
      duracao: 3000
    });
    return projectId;
  }

  static locateUser(app) {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const latlng = [pos.coords.latitude, pos.coords.longitude];
          app.mapEngine.map.flyTo(latlng, 16, { duration: 1.5 });
        },
        () => {
          UIToast.notificar({
            tipo: 'alerta',
            titulo: 'GPS Indisponível',
            mensagem: 'Permissão de localização não concedida.',
            duracao: 3000
          });
        }
      );
    }
  }
}
