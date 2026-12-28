/* ==========================================================================
   ConecteMapas - PrintExporter (Fachada SRP)
   Responsabilidade Única: manter a API pública estável da exportação de
   pranchas delegando para os módulos especializados:
   - PrintExportConfig        (opções, nomes de arquivo e métricas raster)
   - PrintExportPreflight     (conferência pré-voo)
   - PrintExportMapPainter    (ABNT, mapas, tiles, inset e grade)
   - PrintExportTextPainter   (quebra, justificado, bloco de notas e rótulo)
   - PrintExportElementsPainter (norte, escala, carimbo, vértices, legenda, desenho, imagem)
   - PrintExportSheetRenderer (Canvas 2D / CORS / PDF vetorial)
   - PrintExportSession       (trava, progresso, cancelamento e snapshot)
   ========================================================================== */

import { PrintExportMapPainter } from './PrintExportMapPainter.js';
import { PrintExportTextPainter } from './PrintExportTextPainter.js';
import { PrintExportElementsPainter } from './PrintExportElementsPainter.js';
import { PrintExportSheetRenderer } from './PrintExportSheetRenderer.js';
import { PrintExportSession } from './PrintExportSession.js';

export class PrintExporter {
  static exportWithOptions(composer, options = {}, callbacks = {}) {
    return PrintExportSession.run(composer, options, {
      ...callbacks,
      renderPdfPage: callbacks.renderPdfPage || ((...args) => this.renderSheetToPdfPage(...args)),
      renderRaster: callbacks.renderRaster || ((...args) => this.renderSheetWithFallback(...args))
    });
  }

  static exportToPNG(composer, dpi = 300) {
    return this.exportWithOptions(composer, { format: 'png', scope: 'current', dpi });
  }

  static exportToJPEG(composer, dpi = 300, jpegQuality = 0.9) {
    return this.exportWithOptions(composer, { format: 'jpeg', scope: 'current', dpi, jpegQuality });
  }

  static exportToPDF(composer, dpi = 300) {
    return this.exportWithOptions(composer, { format: 'pdf', scope: 'current', dpi });
  }

  static exportAllSheetsToPDF(composer, dpi = 300) {
    return this.exportWithOptions(composer, { format: 'pdf', scope: 'all', dpi });
  }

  // ---- Motor de renderização ----
  static renderSheetWithFallback(composer, requestedDpi = 300) {
    return PrintExportSheetRenderer.renderSheetWithFallback(composer, requestedDpi);
  }

  static renderSheetToCanvas(composer, dpi = 300, includeTiles = true) {
    return PrintExportSheetRenderer.renderSheetToCanvas(composer, dpi, includeTiles);
  }

  static renderSheetToPdfPage(pdf, composer, dpi = 300) {
    return PrintExportSheetRenderer.renderSheetToPdfPage(pdf, composer, dpi);
  }

  static paintSheet(ctx, composer, scaleFactor, wPx, hPx, includeTiles = true) {
    return PrintExportSheetRenderer.paintSheet(ctx, composer, scaleFactor, wPx, hPx, includeTiles);
  }

  // ---- Mapa, moldura ABNT e grade ----
  static drawAbntMarginsFrame(ctx, composer, scaleFactor) {
    return PrintExportMapPainter.drawAbntMarginsFrame(ctx, composer, scaleFactor);
  }

  static drawMapItem(ctx, item, x, y, w, h, composer, scaleFactor, includeTiles) {
    return PrintExportMapPainter.drawMapItem(ctx, item, x, y, w, h, composer, scaleFactor, includeTiles);
  }

  static drawInsetMapExtentBox(ctx, insetMap, composer, lineWidth = 2) {
    return PrintExportMapPainter.drawInsetMapExtentBox(ctx, insetMap, composer, lineWidth);
  }

  static drawMapGraticule(ctx, item, map, x, y, w, h, scaleFactor) {
    return PrintExportMapPainter.drawMapGraticule(ctx, item, map, x, y, w, h, scaleFactor);
  }

  // ---- Textos ----
  static wrapTextLines(ctx, text, maxWidth) {
    return PrintExportTextPainter.wrapTextLines(ctx, text, maxWidth);
  }

  static _roundedRectPath(ctx, x, y, w, h, radius) {
    return PrintExportTextPainter._roundedRectPath(ctx, x, y, w, h, radius);
  }

  static drawTextBlockItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    return PrintExportTextPainter.drawTextBlockItem(ctx, item, x, y, w, h, composer, scaleFactor);
  }

  static drawLabelItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    return PrintExportTextPainter.drawLabelItem(ctx, item, x, y, w, h, composer, scaleFactor);
  }

  // ---- Elementos técnicos e gráficos ----
  static drawNorthArrowItem(ctx, item, x, y, w, h) {
    return PrintExportElementsPainter.drawNorthArrowItem(ctx, item, x, y, w, h);
  }

  static drawScaleBarItem(ctx, item, x, y, w, h, scaleFactor) {
    return PrintExportElementsPainter.drawScaleBarItem(ctx, item, x, y, w, h, scaleFactor);
  }

  static drawTitleBlockItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    return PrintExportElementsPainter.drawTitleBlockItem(ctx, item, x, y, w, h, composer, scaleFactor);
  }

  static drawVerticesTableItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    return PrintExportElementsPainter.drawVerticesTableItem(ctx, item, x, y, w, h, composer, scaleFactor);
  }

  static drawLegendItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    return PrintExportElementsPainter.drawLegendItem(ctx, item, x, y, w, h, composer, scaleFactor);
  }

  static drawDrawingItem(ctx, item, x, y, scaleFactor) {
    return PrintExportElementsPainter.drawDrawingItem(ctx, item, x, y, scaleFactor);
  }

  static drawImageItem(ctx, item, x, y, w, h, scaleFactor, opts) {
    return PrintExportElementsPainter.drawImageItem(ctx, item, x, y, w, h, scaleFactor, opts);
  }
}
