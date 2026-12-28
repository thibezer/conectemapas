/* ==========================================================================
   ConecteMapas - PrintExportPreflight
   Responsabilidade Única: auditoria pré-voo pura das pranchas antes da
   exportação. Nunca bloqueia o usuário; aponta pendências acionáveis.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { BasemapCatalog } from '../../services/BasemapCatalog.js';
import { PrintExportConfig } from './PrintExportConfig.js';

const TOLERANCE_MM = 0.5;

function resolveSheetsToAudit(composer, config) {
  const manager = composer?.sheetsManager;
  const activeId = manager?.activeSheetId || null;
  const activeSheet = {
    id: activeId,
    name: manager?.getCurrentSheet?.()?.name || 'Prancha atual',
    paperSize: composer?.paperSize || { id: 'A4_L', name: 'A4 Paisagem', width: 297, height: 210, marginL: 25, marginO: 7 },
    showAbntMargins: composer?.showAbntMargins !== false,
    items: composer?.items || []
  };

  if (config.format !== 'pdf' || config.scope === 'current' || !Array.isArray(manager?.sheets) || manager.sheets.length <= 1) {
    return [activeSheet];
  }

  const pool = manager.sheets.map((sh) => (sh.id === activeId ? activeSheet : sh));
  if (config.scope === 'selected') {
    const allowed = new Set(config.sheetIds || []);
    const selected = pool.filter((sh) => allowed.has(sh.id));
    return selected.length ? selected : [];
  }
  return pool;
}

function isRemoteHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export class PrintExportPreflight {
  /**
   * Audita prancha(s) alvo conforme as opções normalizadas.
   * @returns {{ warnings: Array<{ code: string, severity: 'warning'|'info', sheetId: string|null, sheetName: string, itemId: string|null, itemName: string, message: string }> }}
   */
  static audit(composer, rawConfig = {}) {
    const config = PrintExportConfig.normalize(rawConfig, composer);
    const warnings = [];
    const sheets = resolveSheetsToAudit(composer, config);
    const multi = sheets.length > 1;
    const prefixFor = (sheetName) => (multi && sheetName ? `[${sheetName}] ` : '');

    for (const sheet of sheets) {
      const paper = sheet.paperSize || { width: 297, height: 210 };
      const margins = sheet.showAbntMargins !== false ? PrintItemsManager.sheetMargins(paper) : null;
      const items = Array.isArray(sheet.items) ? sheet.items : [];
      const prefix = prefixFor(sheet.name);

      // 5. Redução automática de resolução em papel grande (PNG/JPEG)
      if (config.format !== 'pdf') {
        const metrics = PrintExportConfig.computeRasterMetrics(paper, config.dpi);
        if (metrics.downscaled) {
          warnings.push({
            code: 'raster_downscaled',
            severity: 'warning',
            sheetId: sheet.id,
            sheetName: sheet.name,
            itemId: null,
            itemName: '',
            message: `${prefix}Formato grande em ${config.dpi} DPI será ajustado para ~${metrics.effectiveDpi} DPI (${metrics.widthPx}×${metrics.heightPx} px) pelo limite de ${metrics.maxDim} px.`
          });
        }
      }

      for (const item of items) {
        if (!item || item.visible === false) continue;
        const itemName = item.name || item.title || item.type || 'Item';
        const x = Number(item.x) || 0;
        const y = Number(item.y) || 0;
        const w = Number(item.width) || 0;
        const h = Number(item.height) || 0;

        // 1. Tabela de vértices truncada
        if (item.type === 'table_vertices') {
          try {
            const data = PrintItemsManager.verticesTableData(item, {
              features: composer?.features || [],
              layers: composer?.layers || [],
              items
            });
            const cols = PrintItemsManager.resolveVerticesTableColumns(item);
            const fit = PrintItemsManager.verticesTableFit(data, w, h, cols, { showFooter: item.showFooter !== false });
            if (fit.hidden > 0) {
              warnings.push({
                code: 'vertices_truncated',
                severity: 'warning',
                sheetId: sheet.id,
                sheetName: sheet.name,
                itemId: item.id,
                itemName,
                message: `${prefix}"${itemName}": ${fit.hidden} vértice(s) não cabem no quadro atual.`
              });
            }
          } catch (_) {
            // Ignora erro de cálculo em geometria inválida durante pré-voo
          }
        }

        // 2. Item fora da folha ou fora das margens
        const outsidePaper = (
          x < -TOLERANCE_MM ||
          y < -TOLERANCE_MM ||
          x + w > paper.width + TOLERANCE_MM ||
          y + h > paper.height + TOLERANCE_MM
        );
        if (outsidePaper) {
          warnings.push({
            code: 'item_out_of_bounds',
            severity: 'warning',
            sheetId: sheet.id,
            sheetName: sheet.name,
            itemId: item.id,
            itemName,
            message: `${prefix}"${itemName}" ultrapassa os limites da folha e será cortado.`
          });
        } else if (margins) {
          const outsideMargins = (
            x < margins.left - TOLERANCE_MM ||
            y < margins.top - TOLERANCE_MM ||
            x + w > paper.width - margins.right + TOLERANCE_MM ||
            y + h > paper.height - margins.bottom + TOLERANCE_MM
          );
          if (outsideMargins) {
            warnings.push({
              code: 'item_outside_margins',
              severity: 'info',
              sheetId: sheet.id,
              sheetName: sheet.name,
              itemId: item.id,
              itemName,
              message: `${prefix}"${itemName}" ultrapassa a moldura de margens.`
            });
          }
        }

        // 3. Mapa de fundo bloqueado por CORS
        if (item.type === 'map' || item.type === 'inset_map') {
          const rawBasemap = (sheet.id === (composer?.sheetsManager?.activeSheetId || null) && typeof composer?.basemapFor === 'function')
            ? composer.basemapFor(item)
            : item.basemap;
          const basemapId = BasemapCatalog.normalize(rawBasemap);
          if (!BasemapCatalog.isExportable(basemapId)) {
            const basemapName = BasemapCatalog.get(basemapId).name;
            warnings.push({
              code: 'basemap_cors',
              severity: 'warning',
              sheetId: sheet.id,
              sheetName: sheet.name,
              itemId: item.id,
              itemName,
              message: `${prefix}"${itemName}" usa "${basemapName}", que pode ser omitido por CORS. Recomendado usar Esri Satélite.`
            });
          }
        }

        // 4. Imagem externa sujeita a CORS/tempo limite
        if (item.type === 'image' && isRemoteHttpUrl(item.imageUrl)) {
          warnings.push({
            code: 'remote_image_cors',
            severity: 'info',
            sheetId: sheet.id,
            sheetName: sheet.name,
            itemId: item.id,
            itemName,
            message: `${prefix}"${itemName}" usa imagem externa e pode falhar se o servidor bloquear leitura.`
          });
        }
      }
    }

    // 6. Modos temporários ativos na tela
    const hasTempViews = Boolean(composer?.tempViews && composer.tempViews.size > 0);
    const hasRevealHidden = Boolean(composer?.revealHidden && composer.revealHidden.size > 0);
    if (hasTempViews || hasRevealHidden) {
      warnings.push({
        code: 'temp_view_active',
        severity: 'info',
        sheetId: composer?.sheetsManager?.activeSheetId || null,
        sheetName: '',
        itemId: null,
        itemName: '',
        message: 'Isolamentos temporários e "Revelar ocultos" são apenas da tela e não saem no arquivo final.'
      });
    }

    return { warnings };
  }
}
