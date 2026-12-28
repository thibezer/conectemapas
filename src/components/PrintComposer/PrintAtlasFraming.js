/* ==========================================================================
   ConecteMapas - PrintAtlasFraming
   Responsabilidade Única: cálculo de bounding box (polígono, linha, ponto,
   círculo), expansão com margem e rotação, arredondamento para escalas técnicas,
   enquadramento do mapa Leaflet e snapshot/restauração de estados originais.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { Geodesy } from '../../services/Geodesy.js';
import { STANDARD_SCALES } from './PrintAtlasConfig.js';

const clampLat = (v) => Math.max(-90, Math.min(90, v));
const clampLng = (v) => Math.max(-180, Math.min(180, v));

export class PrintAtlasFraming {
  /**
   * Calcula o envelope `{ minLat, maxLat, minLng, maxLng }` de qualquer geometria válida.
   * Coordenadas fora de [-90, 90] / [-180, 180] ou não finitas são ignoradas.
   */
  static computeFeatureBounds(feature) {
    if (!feature || !feature.coordinates) return null;

    const featType = String(feature.type || '').toLowerCase();
    const radius = Number(feature.radius);
    if (
      featType === 'circle' &&
      Array.isArray(feature.coordinates) &&
      typeof feature.coordinates[0] === 'number' &&
      typeof feature.coordinates[1] === 'number' &&
      Number.isFinite(radius) && radius > 0
    ) {
      const [lat, lng] = feature.coordinates;
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        const { lat: mLat, lng: mLng } = Geodesy.metersPerDegree(lat);
        const dLat = mLat > 0 ? radius / mLat : 0;
        const dLng = mLng > 0 ? radius / mLng : 0;
        return {
          minLat: clampLat(lat - dLat),
          maxLat: clampLat(lat + dLat),
          minLng: clampLng(lng - dLng),
          maxLng: clampLng(lng + dLng)
        };
      }
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    const scan = (coords) => {
      if (!Array.isArray(coords)) return;
      if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
        const lat = coords[0];
        const lng = coords[1];
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
        }
        return;
      }
      coords.forEach(scan);
    };

    scan(feature.coordinates);

    if (!Number.isFinite(minLat) || !Number.isFinite(maxLat)) return null;
    return { minLat, maxLat, minLng, maxLng };
  }

  /**
   * Expande o envelope pela margem percentual (respeitando 0%) e compensa a
   * rotação do mapa para evitar que vértices sejam cortados no quadro girado.
   * Retorna `[[south, west], [north, east]]` no formato Leaflet.
   */
  static expandBounds(bounds, marginPct = 15, rotationDeg = 0) {
    const rawPct = (marginPct === '' || marginPct === null || marginPct === undefined) ? 15 : Number(marginPct);
    const pct = Math.max(0, Math.min(100, Number.isFinite(rawPct) ? rawPct : 15));
    const pad = pct / 100;

    let latSpan = bounds.maxLat - bounds.minLat;
    let lngSpan = bounds.maxLng - bounds.minLng;

    let basePadLat = 0;
    let basePadLng = 0;

    if (latSpan === 0 && lngSpan === 0) {
      // Ponto único: evita zoom máximo excessivo
      const minSpan = 0.0008;
      basePadLat = minSpan / 2;
      basePadLng = minSpan / 2;
      latSpan = minSpan;
      lngSpan = minSpan;
    } else if (latSpan === 0) {
      const extra = Math.max(0.0002, lngSpan * 0.1);
      basePadLat = extra / 2;
      latSpan = extra;
    } else if (lngSpan === 0) {
      const extra = Math.max(0.0002, latSpan * 0.1);
      basePadLng = extra / 2;
      lngSpan = extra;
    }

    const normRot = Math.abs(Number(rotationDeg) || 0) % 360;
    let rotPadLat = 0;
    let rotPadLng = 0;
    if (normRot !== 0) {
      const rad = ((normRot % 90) * Math.PI) / 180;
      const rotFactor = Math.cos(rad) + Math.sin(rad);
      const extraFactor = Math.max(0, (rotFactor - 1) / 2);
      rotPadLat = latSpan * extraFactor;
      rotPadLng = lngSpan * extraFactor;
    }

    const padLat = basePadLat + rotPadLat + latSpan * pad;
    const padLng = basePadLng + rotPadLng + lngSpan * pad;

    const southWest = [clampLat(bounds.minLat - padLat), clampLng(bounds.minLng - padLng)];
    const northEast = [clampLat(bounds.maxLat + padLat), clampLng(bounds.maxLng + padLng)];
    return [southWest, northEast];
  }

  /**
   * Arredonda uma escala para cima até a próxima escala técnica padrão.
   */
  static roundUpToStandardScale(rawScale, scales = STANDARD_SCALES) {
    if (!Number.isFinite(rawScale) || rawScale <= 0) return scales[0];
    const threshold = rawScale * 0.995;
    for (const s of scales) {
      if (s >= threshold) return s;
    }
    return Math.ceil(rawScale / 1000) * 1000;
  }

  /**
   * Resolve qual item de mapa da prancha é controlado pelo Atlas.
   */
  static resolveTargetMapItem(items = [], mapItemId = '') {
    if (!Array.isArray(items)) return null;
    if (mapItemId) {
      const found = items.find((i) => i.id === mapItemId && i.type === 'map');
      if (found) return found;
    }
    return items.find((i) => i.type === 'map') || null;
  }

  /**
   * Enquadra o mapa Leaflet na feição conforme o modo de escala configurado
   * e atualiza `mapItem.view` e `mapItem.scale`.
   */
  static frameMapForFeature(leafletMap, mapItem, feature, config = {}) {
    if (!leafletMap || !mapItem || !feature) return false;
    const bounds = this.computeFeatureBounds(feature);
    if (!bounds) return false;

    const cLat = (bounds.minLat + bounds.maxLat) / 2;
    const cLng = (bounds.minLng + bounds.maxLng) / 2;
    const scaleMode = config.scaleMode || 'auto';

    if (scaleMode === 'fixed' && typeof leafletMap.setView === 'function') {
      const targetScale = Math.max(50, Number(config.fixedScale) || 1000);
      const zoom = PrintItemsManager.calculateZoom(targetScale, cLat);
      leafletMap.setView([cLat, cLng], zoom, { animate: false });
    } else {
      const fitBox = this.expandBounds(bounds, config.marginPct, Number(mapItem.rotation) || 0);
      leafletMap.fitBounds(fitBox, { animate: false });
      if (scaleMode === 'rounded' && typeof leafletMap.setZoom === 'function') {
        const c = leafletMap.getCenter();
        const rawScale = PrintItemsManager.calculateScale(leafletMap.getZoom(), c.lat);
        const rounded = this.roundUpToStandardScale(rawScale);
        const targetZoom = PrintItemsManager.calculateZoom(rounded, c.lat);
        leafletMap.setZoom(targetZoom, { animate: false });
      }
    }

    const center = leafletMap.getCenter();
    const zoom = leafletMap.getZoom();
    mapItem.view = { center: [center.lat, center.lng], zoom };
    mapItem.scale = PrintItemsManager.calculateScale(zoom, center.lat);
    return true;
  }

  /**
   * Captura um snapshot leve do enquadramento original de mapas e barras de escala.
   */
  static captureMapStates(items = []) {
    const states = new Map();
    (items || []).forEach((it) => {
      if (it.type === 'map') {
        states.set(it.id, {
          type: 'map',
          view: it.view ? {
            center: Array.isArray(it.view.center) ? [...it.view.center] : it.view.center,
            zoom: it.view.zoom
          } : null,
          hadView: 'view' in it,
          scale: it.scale,
          hadScale: 'scale' in it
        });
      } else if (it.type === 'scale_bar') {
        states.set(it.id, {
          type: 'scale_bar',
          scale: it.scale,
          hadScale: 'scale' in it
        });
      }
    });
    return states;
  }

  static _applyStateToItem(it, saved) {
    if (!it || !saved) return;
    if (saved.type === 'map') {
      if (saved.view) {
        it.view = {
          center: Array.isArray(saved.view.center) ? [...saved.view.center] : saved.view.center,
          zoom: saved.view.zoom
        };
      } else if (!saved.hadView) {
        delete it.view;
      } else {
        it.view = saved.view;
      }
    }
    if (saved.hadScale) {
      it.scale = saved.scale;
    } else {
      delete it.scale;
    }
  }

  /**
   * Restaura os estados originais nos itens da prancha e no Leaflet.
   */
  static restoreMapStates(items = [], states, leafletMaps = null) {
    if (!states) return;
    (items || []).forEach((it) => {
      const saved = states.get(it.id);
      if (!saved) return;
      this._applyStateToItem(it, saved);
      if (saved.type === 'map') {
        const leafletMap = leafletMaps?.get(it.id);
        if (
          leafletMap &&
          typeof leafletMap.setView === 'function' &&
          saved.view &&
          Array.isArray(saved.view.center) &&
          Number.isFinite(saved.view.zoom)
        ) {
          leafletMap.setView(saved.view.center, saved.view.zoom, { animate: false });
        }
      }
    });
  }

  /**
   * Aplica os estados originais salvos sobre um clone profundo de `items`,
   * impedindo que o enquadramento temporário do Atlas seja gravado na prancha.
   */
  static applySavedStatesToClone(items = [], states) {
    const clone = JSON.parse(JSON.stringify(items || []));
    if (!states) return clone;
    clone.forEach((it) => {
      const saved = states.get(it.id);
      if (saved) this._applyStateToItem(it, saved);
    });
    return clone;
  }
}
