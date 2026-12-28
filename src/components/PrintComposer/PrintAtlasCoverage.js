/* ==========================================================================
   ConecteMapas - PrintAtlasCoverage
   Responsabilidade Única: seleção, filtragem textual (sem acentos), exclusão de
   apagadas/ocultas e ordenação natural das feições de cobertura do Atlas
   (módulo puro, sem DOM).
   ========================================================================== */

import { FeatureGeometryUtils } from '../../services/MapEngine/FeatureGeometryUtils.js';

const MAX_SORT_FIELDS = 30;

function stripAccents(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isDeleted(feat) {
  return Boolean(feat?.is_deleted || feat?._deleted || feat?.deleted_at);
}

function isEmptyValue(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

function polygonAreaOf(feat) {
  const t = String(feat?.type || '').toLowerCase();
  if ((t !== 'polygon' && t !== 'multipolygon') || !feat?.coordinates) return 0;
  try {
    return FeatureGeometryUtils.calculatePolygonArea?.(feat.coordinates) || 0;
  } catch (_) {
    return 0;
  }
}

function naturalCompare(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', {
    numeric: true,
    sensitivity: 'base'
  });
}

function matchesFilter(feat, normalizedQuery) {
  if (!normalizedQuery) return true;
  if (stripAccents(feat?.name).includes(normalizedQuery)) return true;
  if (stripAccents(feat?.id).includes(normalizedQuery)) return true;
  const props = feat?.properties;
  if (props && typeof props === 'object') {
    for (const key of Object.keys(props)) {
      if (key.startsWith('_')) continue;
      if (stripAccents(props[key]).includes(normalizedQuery)) return true;
    }
  }
  return false;
}

export class PrintAtlasCoverage {
  static isDeleted(feat) {
    return isDeleted(feat);
  }

  /**
   * Seleciona, filtra e ordena as feições da camada de cobertura configurada.
   * Nunca muta o array original.
   */
  static selectFeatures(features = [], config = {}) {
    const layerId = config?.layerId;
    if (!layerId || !Array.isArray(features) || features.length === 0) return [];

    const includeHidden = Boolean(config.includeHidden);
    const query = stripAccents(String(config.filterText || '').trim());
    const list = features.filter((f) => {
      if (!f || f.layerId !== layerId) return false;
      if (isDeleted(f)) return false;
      if (!includeHidden && f.visible === false) return false;
      return matchesFilter(f, query);
    });

    const sortField = String(config.sortField || 'name');
    const dir = config.sortDir === 'desc' ? -1 : 1;

    if (sortField === 'natural_order') {
      return dir === -1 ? list.slice().reverse() : list;
    }

    if (sortField === 'area_desc' || sortField === 'area_asc') {
      const areaDir = sortField === 'area_desc' ? -1 : 1;
      return list.slice().sort((a, b) => (polygonAreaOf(a) - polygonAreaOf(b)) * areaDir);
    }

    if (sortField === 'id') {
      return list.slice().sort((a, b) => naturalCompare(a.id, b.id) * dir);
    }

    if (sortField.startsWith('prop:')) {
      const propKey = sortField.slice(5);
      return list.slice().sort((a, b) => {
        const va = a.properties?.[propKey];
        const vb = b.properties?.[propKey];
        const emptyA = isEmptyValue(va);
        const emptyB = isEmptyValue(vb);
        if (emptyA && emptyB) return 0;
        if (emptyA) return 1;
        if (emptyB) return -1;
        const na = Number(va);
        const nb = Number(vb);
        if (Number.isFinite(na) && Number.isFinite(nb)) {
          return (na - nb) * dir;
        }
        return naturalCompare(va, vb) * dir;
      });
    }

    // Padrão: ordenação natural por nome (com fallback para id)
    return list.slice().sort((a, b) => naturalCompare(a.name || a.id, b.name || b.id) * dir);
  }

  /**
   * Escolhe a melhor camada inicial: primeiro uma camada com polígonos válidos
   * (preferencialmente visíveis); depois qualquer camada com feições não excluídas.
   */
  static defaultLayerId(layers = [], features = []) {
    if (!Array.isArray(layers) || !Array.isArray(features) || !layers.length) return '';
    const live = features.filter((f) => f && !isDeleted(f));
    const isPoly = (f) => {
      const t = String(f.type || '').toLowerCase();
      return t === 'polygon' || t === 'multipolygon';
    };

    const visiblePolyLayer = layers.find((l) => live.some((f) => f.layerId === l.id && f.visible !== false && isPoly(f)));
    if (visiblePolyLayer) return visiblePolyLayer.id;

    const anyPolyLayer = layers.find((l) => live.some((f) => f.layerId === l.id && isPoly(f)));
    if (anyPolyLayer) return anyPolyLayer.id;

    const anyVisibleLayer = layers.find((l) => live.some((f) => f.layerId === l.id && f.visible !== false));
    if (anyVisibleLayer) return anyVisibleLayer.id;

    const anyLayer = layers.find((l) => live.some((f) => f.layerId === l.id));
    return anyLayer ? anyLayer.id : '';
  }

  /**
   * Lista até 30 chaves públicas de propriedades presentes nas feições da camada
   * para oferecer como opção de ordenação (`prop:<chave>`).
   */
  static availableSortFields(features = [], layerId = '') {
    if (!layerId || !Array.isArray(features)) return [];
    const seen = new Set();
    for (const f of features) {
      if (!f || f.layerId !== layerId || isDeleted(f) || !f.properties) continue;
      for (const key of Object.keys(f.properties)) {
        if (key.startsWith('_')) continue;
        seen.add(key);
        if (seen.size >= MAX_SORT_FIELDS) return [...seen].sort(naturalCompare);
      }
    }
    return [...seen].sort(naturalCompare);
  }

  /**
   * Mantém o índice sempre dentro de [0, total - 1] (ou 0 quando vazio).
   */
  static clampIndex(index, total) {
    if (!Number.isFinite(total) || total <= 0) return 0;
    const i = Math.trunc(Number(index) || 0);
    return Math.max(0, Math.min(total - 1, i));
  }
}
