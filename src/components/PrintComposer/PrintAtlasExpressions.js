/* ==========================================================================
   ConecteMapas - PrintAtlasExpressions
   Responsabilidade Única: catálogo e avaliação de expressões dinâmicas do Atlas
   ([% ... %], [@...], {...}) usando a fonte única de cálculo métrico
   (FeatureGeometryUtils). Módulo puro, sem DOM.
   ========================================================================== */

import { FeatureGeometryUtils } from '../../services/MapEngine/FeatureGeometryUtils.js';

export const EXPRESSION_CATALOG = Object.freeze([
  { token: '[% feature.name %]', label: 'Nome da feição' },
  { token: '[% feature.layer %]', label: 'Camada' },
  { token: '[% area_ha %]', label: 'Área (ha)' },
  { token: '[% area_m2 %]', label: 'Área (m²)' },
  { token: '[% perimetro %]', label: 'Perímetro' },
  { token: '[% extensao %]', label: 'Extensão' },
  { token: '[% scale %]', label: 'Escala' },
  { token: '[% atlas.index %]', label: 'Página atual' },
  { token: '[% atlas.total %]', label: 'Total de páginas' },
  { token: '[% atlas.pages %]', label: 'Paginação (01/12)' },
  { token: '[% project.name %]', label: 'Projeto' },
  { token: '[% sheet.name %]', label: 'Prancha' },
  { token: '[% date %]', label: 'Data' }
]);

const hasOwn = Object.prototype.hasOwnProperty;

function computeMetrics(feature) {
  const props = feature?.properties || {};
  let areaHa = '';
  let areaM2 = '';
  let perimeter = props['Perímetro'] || '';
  let length = props['Extensão'] || '';
  let radius = props['Raio'] || '';

  if (!feature || !feature.coordinates) {
    return { areaHa, areaM2, perimeter, length, radius };
  }

  const featType = String(feature.type || '').toLowerCase();
  const computed = FeatureGeometryUtils.computeMetricProperties?.(feature) || {};

  if (featType === 'polygon' || featType === 'multipolygon') {
    const m2 = FeatureGeometryUtils.calculatePolygonArea?.(feature.coordinates) || 0;
    if (m2 > 0) {
      areaM2 = `${Math.round(m2).toLocaleString('pt-BR')} m²`;
      areaHa = `${(m2 / 10000).toFixed(4)} ha`;
      if (computed['Perímetro']) {
        perimeter = computed['Perímetro'];
      } else if (FeatureGeometryUtils.calculatePolygonPerimeter && FeatureGeometryUtils.formatLength) {
        perimeter = FeatureGeometryUtils.formatLength(
          FeatureGeometryUtils.calculatePolygonPerimeter(feature.coordinates)
        );
      }
    }
  } else if (featType === 'linestring') {
    length = computed['Extensão'] || length;
  } else if (featType === 'circle') {
    areaHa = computed['Área Coberta'] || areaHa;
    radius = computed['Raio'] || radius;
  }

  return { areaHa, areaM2, perimeter, length, radius };
}

export class PrintAtlasExpressions {
  static evaluate(text, ctx = {}) {
    if (typeof text !== 'string' || !text) return text;

    const feature = ctx.feature || null;
    const props = feature?.properties || {};
    const featName = feature?.name || props.nome || props.name || feature?.id || '';
    const layerName = ctx.layerName || '';
    const { areaHa, areaM2, perimeter, length, radius } = computeMetrics(feature);

    const total = Math.max(0, Math.trunc(Number(ctx.total) || 0));
    const index = Math.max(0, Math.trunc(Number(ctx.index) || 0));
    const displayIndex = total > 0 ? Math.min(total, index + 1) : 0;
    const padLen = Math.max(2, String(Math.max(1, total)).length);
    const pageStr = total > 0 ? String(displayIndex).padStart(padLen, '0') : '00';
    const totalStr = total > 0 ? String(total).padStart(padLen, '0') : '00';
    const scaleFormatted = Number.isFinite(Number(ctx.mapScale)) && Number(ctx.mapScale) > 0
      ? `1:${Math.round(Number(ctx.mapScale)).toLocaleString('pt-BR')}`
      : 'Indicada';

    const vars = {
      'feature.name': featName,
      'feicao.nome': featName,
      'nome': featName,
      'feature.id': feature?.id || '',
      'id': feature?.id || '',
      'feature.layer': layerName,
      'camada': layerName,
      'feature.area_ha': areaHa,
      'area_ha': areaHa,
      'feature.area_m2': areaM2,
      'area_m2': areaM2,
      'feature.perimeter': perimeter,
      'perimetro': perimeter,
      'feature.length': length,
      'extensao': length,
      'feature.radius': radius,
      'raio': radius,
      'project.name': ctx.projectName || 'Projeto',
      'projeto': ctx.projectName || 'Projeto',
      'sheet.name': ctx.sheetName || 'Prancha',
      'prancha': ctx.sheetName || 'Prancha',
      'scale': scaleFormatted,
      'escala': scaleFormatted,
      'date': new Date().toLocaleDateString('pt-BR'),
      'data': new Date().toLocaleDateString('pt-BR'),
      'atlas.index': String(total > 0 ? index + 1 : 0),
      'atlas.total': String(total),
      'atlas.page': pageStr,
      'atlas.pages': `${pageStr}/${totalStr}`
    };

    Object.keys(props).forEach((k) => {
      if (k.startsWith('_')) return;
      vars[`prop.${k}`] = props[k];
      if (!hasOwn.call(vars, k)) vars[k] = props[k];
    });

    return text.replace(/\[%\s*([^%]+?)\s*%\]|\{\s*([^}]+?)\s*\}|\[@\s*([^\]]+?)\s*\]/g, (match, p1, p2, p3) => {
      const key = (p1 || p2 || p3 || '').trim();
      if (!key || key.startsWith('_') || key.startsWith('prop._')) return match;
      if (hasOwn.call(vars, key) && vars[key] !== undefined) return vars[key];
      if (hasOwn.call(props, key) && props[key] !== undefined) return props[key];
      return match;
    });
  }

  /**
   * Sanitiza um nome de arquivo gerado a partir de expressão ou nome de projeto.
   */
  static sanitizeFileName(raw, fallback = 'atlas') {
    const clean = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 100);
    return clean || fallback;
  }
}
