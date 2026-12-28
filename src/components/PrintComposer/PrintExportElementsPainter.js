/* ==========================================================================
   ConecteMapas - PrintExportElementsPainter
   Responsabilidade Única: desenho dos elementos técnicos e gráficos da prancha
   (seta norte, barra de escala, carimbo, tabela de vértices, legenda, desenho
   do kit e imagem com timeout de segurança).
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintDrawing } from './PrintDrawing.js';
import { PrintCanvasEngine } from './PrintCanvasEngine.js';
import { PrintTitleBlockRenderer } from './PrintTitleBlockRenderer.js';

export const IMAGE_LOAD_TIMEOUT_MS = 10000;

export class PrintExportElementsPainter {
  static drawNorthArrowItem(ctx, item, x, y, w, h) {
    PrintItemsManager.drawNorthArrow(ctx, item, x, y, w, h);
  }

  /**
   * Barra de escala gráfica, com as mesmas medidas da tela (.cm-item-scale-bar, em px de tela × k).
   */
  static drawScaleBarItem(ctx, item, x, y, w, h, scaleFactor) {
    const k = scaleFactor / PrintCanvasEngine.BASE_PX_PER_MM;
    const model = PrintItemsManager.scaleBarModel(item, item.scale || 10000);
    const barStyle = ['double', 'line_ticks'].includes(item.barStyle) ? item.barStyle : 'alternating';
    const barColor = PrintItemsManager.sanitizeColor(item.barColor, '#000000');
    const showBox = item.showBox !== false;

    ctx.save();
    if (showBox) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = barColor;
      ctx.lineWidth = k;
      ctx.strokeRect(x + k / 2, y + k / 2, w - k, h - k);
    }

    const titleH = model.showText ? 8.6 * k : 0;
    const titleGap = model.showText ? 2 * k : 0;
    const rulerH = 6 * k;
    const labelsH = 9 * k;
    const total = titleH + titleGap + 2 * k + rulerH + 2 * k + labelsH;
    let top = y + (h - total) / 2;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = barColor;
    if (model.showText) {
      ctx.font = `bold ${7.5 * k}px Arial, sans-serif`;
      ctx.fillText(model.scaleText, x + w / 2, top + titleH / 2);
    }
    top += titleH + titleGap + 2 * k;

    const barW = w * model.ratio;
    const barX = x + (w - barW) / 2;
    const segW = barW / model.segments;
    if (barStyle === 'double') {
      const halfH = rulerH / 2;
      for (let i = 0; i < model.segments; i++) {
        const topDark = i % 2 === 0;
        ctx.fillStyle = topDark ? barColor : '#ffffff';
        ctx.fillRect(barX + i * segW, top, segW, halfH);
        ctx.fillStyle = topDark ? '#ffffff' : barColor;
        ctx.fillRect(barX + i * segW, top + halfH, segW, halfH);
      }
      ctx.strokeStyle = barColor;
      ctx.lineWidth = k;
      ctx.strokeRect(barX + k / 2, top + k / 2, barW - k, rulerH - k);
    } else if (barStyle === 'line_ticks') {
      ctx.strokeStyle = barColor;
      ctx.lineWidth = Math.max(1, k * 1.2);
      ctx.beginPath();
      const baseY = top + rulerH;
      ctx.moveTo(barX, baseY);
      ctx.lineTo(barX + barW, baseY);
      for (let i = 0; i <= model.segments; i++) {
        const tx = barX + i * segW;
        ctx.moveTo(tx, top + (i % 2 === 0 ? 0 : rulerH * 0.35));
        ctx.lineTo(tx, baseY);
      }
      ctx.stroke();
    } else {
      for (let i = 0; i < model.segments; i++) {
        ctx.fillStyle = i % 2 === 0 ? barColor : '#ffffff';
        ctx.fillRect(barX + i * segW, top, segW, rulerH);
      }
      ctx.strokeStyle = barColor;
      ctx.lineWidth = k;
      ctx.strokeRect(barX + k / 2, top + k / 2, barW - k, rulerH - k);
    }

    top += rulerH + 2 * k;
    ctx.fillStyle = barColor;
    ctx.font = `bold ${7 * k}px Arial, sans-serif`;
    model.labels.forEach(l => ctx.fillText(l.text, barX + barW * l.position, top + 4 * k));
    ctx.restore();
  }

  /**
   * Renderiza o Selo / Carimbo Técnico (mesmo desenho da tela).
   */
  static drawTitleBlockItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    ctx.save();
    ctx.translate(x, y);
    composer.drawCanvasItem(ctx, item, scaleFactor);
    ctx.restore();
  }

  /**
   * Tabela de Vértices Topográfica. As medidas (PrintItemsManager.VERT_TABLE) e o ajuste de escala
   * (verticesTableFit) são os mesmos da tela.
   */
  static drawVerticesTableItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    const T = PrintItemsManager.VERT_TABLE;
    const k = scaleFactor / T.PX_PER_MM;
    const isAreas = item.tableMode === 'areas';
    const atlasActive = composer?.atlas?.isActive ? composer.atlas.isActive() : composer?.atlas?.enabled;
    const targetId = item.targetFeatureId || (atlasActive ? composer.atlas.getCurrentFeature()?.id : null);
    const data = PrintItemsManager.verticesTableData({ ...item, targetFeatureId: targetId }, {
      features: composer?.features || [],
      layers: composer?.layers || [],
      items: composer?.items || [],
      atlasFeatureId: atlasActive ? composer.atlas.getCurrentFeature()?.id : null
    });
    const baseCols = PrintItemsManager.resolveVerticesTableColumns(item);
    const showFooter = item.showFooter !== false;
    const fit = PrintItemsManager.verticesTableFit(data, item.width, item.height, baseCols, { showFooter });
    const fitText = (text, maxW) => PrintTitleBlockRenderer.fit(ctx, text, maxW);

    const bw = T.BORDER * k;
    const ix = x + bw;
    const iy = y + bw;
    const iw = w - bw * 2;
    const ih = h - bw * 2;
    const headH = T.HEAD * k;
    const subH = T.SUB * k;
    const rowH = fit.rowH * k;
    const footH = T.FOOT * k;
    const px = T.FONT * fit.scale * k;
    const pad = 3 * fit.scale * k;
    const hair = Math.max(0.5, k);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.textBaseline = 'middle';

    // Cabeçalho
    ctx.fillStyle = item.headerBgColor ? PrintItemsManager.sanitizeColor(item.headerBgColor, '#000000') : '#000000';
    ctx.fillRect(ix, iy, iw, headH);
    const datum = PrintItemsManager.verticesTableDatum(data, item);
    let datumW = 0;
    if (datum) {
      ctx.font = `${T.FONT * k}px Arial, sans-serif`;
      datumW = ctx.measureText(datum).width;
      ctx.fillStyle = '#d9d9d9';
      ctx.textAlign = 'right';
      ctx.fillText(datum, ix + iw - 5 * k, iy + headH / 2);
    }
    const defaultTitle = isAreas ? 'QUADRO DE ÁREAS E PERÍMETROS' : 'TABELA DE COORDENADAS E CONFRONTAÇÕES';
    const headerTitle = item.title || defaultTitle;
    ctx.font = `bold ${7 * k}px Arial, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(fitText(headerTitle, iw - 10 * k - datumW - (datum ? 6 * k : 0)), ix + 5 * k, iy + headH / 2);

    // Colunas
    const cols = baseCols.map((c, i) => ({ ...c, x0: ix + baseCols.slice(0, i).reduce((s, q) => s + q.pct * iw, 0), w: c.pct * iw }));
    const subY = iy + headH;
    ctx.fillStyle = '#e8ecef';
    ctx.fillRect(ix, subY, iw, subH);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = hair;
    ctx.beginPath();
    ctx.moveTo(ix, subY + subH);
    ctx.lineTo(ix + iw, subY + subH);
    cols.slice(0, -1).forEach(c => { ctx.moveTo(c.x0 + c.w, subY); ctx.lineTo(c.x0 + c.w, subY + subH); });
    ctx.stroke();
    ctx.fillStyle = '#111111';
    ctx.textAlign = 'center';
    ctx.font = `bold ${px}px Arial, sans-serif`;
    cols.forEach(c => ctx.fillText(fitText(c.label, c.w - pad * 2), c.x0 + c.w / 2, subY + subH / 2));

    // Linhas
    const rowsY = subY + subH;
    if (!data.vertices.length) {
      ctx.fillStyle = '#888888';
      ctx.font = `${px}px Arial, sans-serif`;
      ctx.fillText(fitText(PrintItemsManager.verticesTableEmptyMessage(item, data), iw - pad * 2), ix + iw / 2, rowsY + rowH / 2);
    }
    data.vertices.slice(0, fit.shown).forEach((v, i) => {
      const ry = rowsY + rowH * i;
      if (i % 2 === 1) { ctx.fillStyle = '#f8f9fa'; ctx.fillRect(ix, ry, iw, rowH); }
      ctx.strokeStyle = '#e0e0e0';
      ctx.lineWidth = hair;
      ctx.beginPath();
      ctx.moveTo(ix, ry + rowH);
      ctx.lineTo(ix + iw, ry + rowH);
      cols.slice(0, -1).forEach(c => { ctx.moveTo(c.x0 + c.w, ry); ctx.lineTo(c.x0 + c.w, ry + rowH); });
      ctx.stroke();
      cols.forEach(c => {
        const isName = c.key === 'name';
        ctx.font = isName ? `bold ${px}px Arial, Helvetica, sans-serif` : `${px}px Arial, Helvetica, sans-serif`;
        ctx.fillStyle = '#000000';
        ctx.fillText(fitText(String(v[c.key] ?? ''), c.w - pad * 2), c.x0 + c.w / 2, ry + rowH / 2);
      });
    });
    if (fit.hidden > 0) {
      const ry = rowsY + rowH * fit.shown;
      ctx.fillStyle = '#fff3cd';
      ctx.fillRect(ix, ry, iw, rowH);
      ctx.fillStyle = '#333333';
      ctx.font = `bold ${px}px Arial, sans-serif`;
      ctx.fillText(fitText(`… +${fit.hidden} vértice(s) não cabem: aumente a tabela (total: ${data.vertices.length})`, iw - pad * 2), ix + iw / 2, ry + rowH / 2);
    }

    // Rodapé
    if (showFooter && data.vertices.length > 0) {
      const foot = PrintItemsManager.verticesFooterParts(data);
      const fy = iy + ih - footH;
      ctx.fillStyle = '#eef2f5';
      ctx.fillRect(ix, fy, iw, footH);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = hair;
      ctx.beginPath();
      ctx.moveTo(ix, fy);
      ctx.lineTo(ix + iw, fy);
      ctx.stroke();

      const parts = (size) => {
        const width = (t, bold) => { ctx.font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`; return ctx.measureText(t).width; };
        return {
          left: [[`Área${isAreas ? ' total' : ''}: `, false], [foot.area, true], [` ${foot.hectares}`, false]],
          right: [[`Perímetro${isAreas ? ' total' : ''}: `, false], [foot.perimeter, true]],
          width
        };
      };
      let size = T.FONT * k;
      let p = parts(size);
      const total = (pt) => [...pt.left, ...pt.right].reduce((s, [t, b]) => s + pt.width(t, b), 0) + 12 * k + 8 * k;
      while (total(p) > iw && size > T.FONT * k * 0.5) { size *= 0.94; p = parts(size); }
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'left';
      let cx = ix + 6 * k;
      p.left.forEach(([t, b]) => { ctx.font = `${b ? 'bold ' : ''}${size}px Arial, sans-serif`; ctx.fillText(t, cx, fy + footH / 2); cx += p.width(t, b); });
      cx = ix + iw - 6 * k - p.right.reduce((s, [t, b]) => s + p.width(t, b), 0);
      p.right.forEach(([t, b]) => { ctx.font = `${b ? 'bold ' : ''}${size}px Arial, sans-serif`; ctx.fillText(t, cx, fy + footH / 2); cx += p.width(t, b); });
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = bw;
    ctx.strokeRect(x + bw / 2, y + bw / 2, w - bw, h - bw);
    ctx.restore();
  }

  /**
   * Renderiza a Legenda Temática (mesmo desenho da tela).
   */
  static drawLegendItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    ctx.save();
    ctx.translate(x, y);
    composer.drawCanvasItem(ctx, item, scaleFactor);
    ctx.restore();
  }

  /**
   * Desenho (elementos do kit): o MESMO pintor da tela, no contexto do PDF/PNG.
   */
  static drawDrawingItem(ctx, item, x, y, scaleFactor) {
    ctx.save();
    try {
      PrintDrawing.paint(ctx, item, scaleFactor, { x, y });
    } finally {
      ctx.restore();
    }
  }

  /**
   * Renderiza imagem/logotipo respeitando objectFit ('contain' | 'cover'),
   * com timeout de segurança para não travar a exportação em servidores lentos.
   */
  static async drawImageItem(
    ctx,
    item,
    x,
    y,
    w,
    h,
    scaleFactor = PrintCanvasEngine.BASE_PX_PER_MM,
    { timeoutMs = IMAGE_LOAD_TIMEOUT_MS } = {}
  ) {
    if (!item.imageUrl) return { usedFallback: false, timedOut: false };
    const k = (Number(scaleFactor) || PrintCanvasEngine.BASE_PX_PER_MM) / PrintCanvasEngine.BASE_PX_PER_MM;

    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      let timer = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        img.onload = null;
        img.onerror = null;
        resolve(result);
      };

      const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : IMAGE_LOAD_TIMEOUT_MS;
      timer = setTimeout(() => {
        console.warn('[PrintExportElementsPainter] Tempo limite ao carregar imagem:', item.imageUrl);
        ctx.rasterBlocked = true;
        finish({ usedFallback: true, timedOut: true });
      }, safeTimeout);

      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (settled) return;
        let usedFallback = false;
        try {
          const iw = img.naturalWidth || img.width || w;
          const ih = img.naturalHeight || img.height || h;
          const fit = item.objectFit === 'cover' ? 'cover' : 'contain';
          let dx = x, dy = y, dw = w, dh = h;
          if (iw > 0 && ih > 0 && w > 0 && h > 0) {
            const scale = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
            dw = iw * scale;
            dh = ih * scale;
            dx = x + (w - dw) / 2;
            dy = y + (h - dh) / 2;
          }
          ctx.save();
          const rot = Number(item.rotation) || 0;
          if (rot) {
            ctx.translate(x + w / 2, y + h / 2);
            ctx.rotate((rot * Math.PI) / 180);
            ctx.translate(-(x + w / 2), -(y + h / 2));
          }
          if (item.opacity != null && 'globalAlpha' in ctx) {
            ctx.globalAlpha = Math.min(1, Math.max(0.05, Number(item.opacity) || 1));
          }
          if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
          }
          ctx.drawImage(img, dx, dy, dw, dh);
          const strokeW = (Number(item.strokeWidth) || 0) * k;
          if (strokeW > 0) {
            ctx.strokeStyle = PrintItemsManager.sanitizeColor(item.strokeColor, '#000000');
            ctx.lineWidth = strokeW;
            ctx.strokeRect(x + strokeW / 2, y + strokeW / 2, w - strokeW, h - strokeW);
          }
          ctx.restore();
        } catch (e) {
          console.warn('[PrintExportElementsPainter] Imagem omitida por restrição de CORS ou falha de desenho:', e);
          ctx.rasterBlocked = true;
          usedFallback = true;
          try { ctx.restore(); } catch (_) {}
        }
        finish({ usedFallback, timedOut: false });
      };

      img.onerror = () => {
        if (settled) return;
        console.warn('[PrintExportElementsPainter] Imagem não carregada (possível bloqueio de CORS):', item.imageUrl);
        ctx.rasterBlocked = true;
        finish({ usedFallback: true, timedOut: false });
      };

      img.src = item.imageUrl;
    });
  }
}
