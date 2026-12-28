/* ==========================================================================
   ConecteMapas - PrintExportSheetRenderer
   Responsabilidade Única: renderização pura de uma prancha montada em
   Canvas 2D (com salvaguarda CORS e teto GPU) ou página vetorial do jsPDF.
   Sem dependência de UI, toasts ou download.
   ========================================================================== */

import { PdfVectorContext } from './PdfVectorContext.js';
import { PrintFonts } from './PrintFonts.js';
import { PrintExportConfig } from './PrintExportConfig.js';
import { PrintExportMapPainter } from './PrintExportMapPainter.js';
import { PrintExportTextPainter } from './PrintExportTextPainter.js';
import { PrintExportElementsPainter } from './PrintExportElementsPainter.js';

export class PrintExportSheetRenderer {
  /**
   * Renderiza a folha com salvaguarda automática contra bloqueio de CORS.
   */
  static async renderSheetWithFallback(composer, requestedDpi = 300) {
    let canvas;
    let usedFallback = false;

    try {
      canvas = await this.renderSheetToCanvas(composer, requestedDpi, true);
      // Teste de integridade CORS (se o canvas estiver manchado, lança SecurityError aqui)
      canvas.toDataURL('image/png', 0.1);
    } catch (taintErr) {
      const isSecurity = taintErr?.name === 'SecurityError' || String(taintErr).includes('Tainted') || String(taintErr).includes('tainted');
      if (isSecurity) {
        console.warn('[PrintExportSheetRenderer] Tiles restringiram CORS. Re-renderizando com fundo técnico...');
        usedFallback = true;
        canvas = await this.renderSheetToCanvas(composer, requestedDpi, false);
      } else {
        throw taintErr;
      }
    }

    const meta = canvas?._exportMeta || PrintExportConfig.computeRasterMetrics(composer.paperSize, requestedDpi);
    return {
      canvas,
      usedFallback: usedFallback || Boolean(canvas?._rasterBlocked),
      effectiveDpi: meta.effectiveDpi,
      downscaled: meta.downscaled,
      widthPx: meta.widthPx,
      heightPx: meta.heightPx
    };
  }

  /**
   * Renderiza a composição inteira em um Canvas respeitando o limite GPU de 8192 px.
   */
  static async renderSheetToCanvas(composer, dpi = 300, includeTiles = true) {
    const metrics = PrintExportConfig.computeRasterMetrics(composer.paperSize, dpi);
    const { scaleFactor, widthPx: wPx, heightPx: hPx } = metrics;

    const canvas = document.createElement('canvas');
    canvas.width = wPx;
    canvas.height = hPx;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });

    await this.paintSheet(ctx, composer, scaleFactor, wPx, hPx, includeTiles);
    if (ctx.rasterBlocked) canvas._rasterBlocked = true;
    canvas._exportMeta = metrics;
    return canvas;
  }

  /**
   * Adiciona a prancha montada à página ATUAL do jsPDF em VETOR.
   */
  static async renderSheetToPdfPage(pdf, composer, dpi = 300) {
    const scaleFactor = dpi / 25.4;
    const wPx = Math.round(composer.paperSize.width * scaleFactor);
    const hPx = Math.round(composer.paperSize.height * scaleFactor);
    await PrintFonts.preloadForPdf();
    const ctx = new PdfVectorContext(pdf, { pxPerMm: scaleFactor });
    try {
      await this.paintSheet(ctx, composer, scaleFactor, wPx, hPx, true);
    } finally {
      ctx.finish();
    }
    return { usedFallback: Boolean(ctx.rasterBlocked) };
  }

  /**
   * Desenha papel, moldura e todos os itens visíveis da prancha num contexto 2D ou PdfVectorContext.
   */
  static async paintSheet(ctx, composer, scaleFactor, wPx, hPx, includeTiles = true) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, wPx, hPx);

    if (composer.showAbntMargins) {
      PrintExportMapPainter.drawAbntMarginsFrame(ctx, composer, scaleFactor);
    }

    for (const item of composer.items) {
      if (item.visible === false) continue;

      const x = Math.round(item.x * scaleFactor);
      const y = Math.round(item.y * scaleFactor);
      const w = Math.round(item.width * scaleFactor);
      const h = Math.round(item.height * scaleFactor);

      switch (item.type) {
        case 'map':
        case 'inset_map':
          await PrintExportMapPainter.drawMapItem(ctx, item, x, y, w, h, composer, scaleFactor, includeTiles);
          break;
        case 'north_arrow':
          PrintExportElementsPainter.drawNorthArrowItem(ctx, item, x, y, w, h);
          break;
        case 'scale_bar':
          PrintExportElementsPainter.drawScaleBarItem(ctx, item, x, y, w, h, scaleFactor);
          break;
        case 'title_block':
          PrintExportElementsPainter.drawTitleBlockItem(ctx, item, x, y, w, h, composer, scaleFactor);
          break;
        case 'table_vertices':
          PrintExportElementsPainter.drawVerticesTableItem(ctx, item, x, y, w, h, composer, scaleFactor);
          break;
        case 'text_block':
          PrintExportTextPainter.drawTextBlockItem(ctx, item, x, y, w, h, composer, scaleFactor);
          break;
        case 'legend':
          PrintExportElementsPainter.drawLegendItem(ctx, item, x, y, w, h, composer, scaleFactor);
          break;
        case 'drawing':
          PrintExportElementsPainter.drawDrawingItem(ctx, item, x, y, scaleFactor);
          break;
        case 'image':
          await PrintExportElementsPainter.drawImageItem(ctx, item, x, y, w, h, scaleFactor);
          break;
        case 'label':
          PrintExportTextPainter.drawLabelItem(ctx, item, x, y, w, h, composer, scaleFactor);
          break;
        default:
          break;
      }
    }
  }
}
