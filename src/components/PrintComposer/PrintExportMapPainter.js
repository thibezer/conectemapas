/* ==========================================================================
   ConecteMapas - PrintExportMapPainter
   Responsabilidade Única: desenho da moldura ABNT (espessura real em mm e
   4 marcas de canto), quadros de mapa/inset com tiles e vetores (PrintMapRenderer),
   caixa de abrangência do inset e grade cartográfica.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintMapRenderer } from './PrintMapRenderer.js';
import { PrintCanvasEngine } from './PrintCanvasEngine.js';
import { BasemapCatalog } from '../../services/BasemapCatalog.js';

export class PrintExportMapPainter {
  /**
   * Desenha a moldura nas margens da folha (ABNT ou personalizadas),
   * com espessura física em mm (invariante ao DPI) e marcas nos 4 cantos.
   */
  static drawAbntMarginsFrame(ctx, composer, scaleFactor) {
    const m = PrintItemsManager.sheetMargins(composer.paperSize);
    const mL = Math.round(m.left * scaleFactor);
    const mO = Math.round(m.top * scaleFactor);
    const w = Math.round(composer.paperSize.width * scaleFactor);
    const h = Math.round(composer.paperSize.height * scaleFactor);
    const innerW = w - mL - Math.round(m.right * scaleFactor);
    const innerH = h - mO - Math.round(m.bottom * scaleFactor);

    ctx.save();
    // 0,35 mm físicos: consistente em 150 DPI e 300 DPI
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(0.75, 0.35 * scaleFactor);
    ctx.strokeRect(mL, mO, innerW, innerH);

    // Marcas de dobra/registro nos 4 cantos da moldura
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = Math.max(0.5, 0.15 * scaleFactor);
    const tickLen = Math.round(5 * scaleFactor);
    const corners = [
      [mL, mO],
      [mL + innerW, mO],
      [mL, mO + innerH],
      [mL + innerW, mO + innerH]
    ];
    ctx.beginPath();
    for (const [cx, cy] of corners) {
      ctx.moveTo(cx - tickLen, cy);
      ctx.lineTo(cx + tickLen, cy);
      ctx.moveTo(cx, cy - tickLen);
      ctx.lineTo(cx, cy + tickLen);
    }
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Renderiza mapa com tiles e geometrias vetoriais nativas em alta resolução.
   * Protege a restauração de `domEl.style.transform` com `try/finally`.
   */
  static async drawMapItem(ctx, item, x, y, w, h, composer, scaleFactor, includeTiles) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    // Fundo efetivo: o do modelo de vista vinculado, quando ele controla o fundo
    const basemapId = BasemapCatalog.normalize(composer.basemapFor ? composer.basemapFor(item) : item.basemap);
    ctx.fillStyle = BasemapCatalog.backgroundOf(basemapId);
    ctx.fillRect(x, y, w, h);

    const domEl = typeof document !== 'undefined' ? document.getElementById(`leaf-map-${item.id}`) : null;
    const map = composer.leafletMaps?.get?.(item.id);

    if (domEl && map) {
      // Contêiner do Leaflet em px CSS (offsetWidth ignora transformações). Mapa girado: é maior que o
      // quadro (PrintComposerModal.layoutMapRotation), centrado nele e girado por CSS.
      const cw = domEl.offsetWidth || w;
      const ch = domEl.offsetHeight || h;
      const frameW = domEl.parentElement?.clientWidth || cw;
      const frameH = domEl.parentElement?.clientHeight || ch;
      if (!(cw > 0) || !(ch > 0) || !(frameW > 0) || !(frameH > 0) || !(w > 0) || !(h > 0)) {
        ctx.restore();
        return;
      }

      // px de exportação por px CSS (a escala do item na prancheta não conta: o contêiner é medido sem ela)
      const s = w / frameW;
      const rot = ((Number(item.rotation) || 0) * Math.PI) / 180;
      const inMapSpace = (draw) => {
        ctx.save();
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate(rot);
        ctx.scale(s, s);
        ctx.translate(-cw / 2, -ch / 2);
        try { draw(); } finally { ctx.restore(); }
      };

      // 1. Renderiza Tiles de Imagem (se habilitado)
      if (includeTiles && BasemapCatalog.get(basemapId).tiles.length) {
        let tiles = [];
        const spun = domEl.style.transform;
        try {
          // Posições dos tiles com o contêiner sem rotação (o retângulo de um elemento girado é a caixa envolvente)
          domEl.style.transform = 'none';
          const mapRect = domEl.getBoundingClientRect();
          const screenPerCss = (mapRect.width > 0 && cw > 0) ? mapRect.width / cw : 1;
          tiles = Array.from(domEl.querySelectorAll('.leaflet-tile-pane img'))
            .filter(img => img.complete && img.naturalWidth > 0)
            .map((img) => {
              const r = img.getBoundingClientRect();
              return {
                img,
                left: (r.left - mapRect.left) / screenPerCss,
                top: (r.top - mapRect.top) / screenPerCss,
                width: r.width / screenPerCss,
                height: r.height / screenPerCss
              };
            });
        } finally {
          domEl.style.transform = spun;
        }

        // No PDF vetorial os tiles são juntados num único raster (sem emendas nem centenas de imagens)
        const vector = ctx.isVector === true;
        const k = vector ? Math.min(1, 4096 / Math.max(cw * s, ch * s)) : 1;
        const drawTiles = (target) => tiles.forEach((t) => {
          try {
            target.drawImage(t.img, t.left, t.top, t.width, t.height);
          } catch (_) {
            // Ignora falha em tile específico
          }
        });

        if (vector) {
          const tileCanvas = document.createElement('canvas');
          tileCanvas.width = Math.max(1, Math.round(cw * s * k));
          tileCanvas.height = Math.max(1, Math.round(ch * s * k));
          tileCanvas._opaque = true;
          const tileCtx = tileCanvas.getContext('2d');
          tileCtx.fillStyle = BasemapCatalog.backgroundOf(basemapId);
          tileCtx.fillRect(0, 0, tileCanvas.width, tileCanvas.height);
          tileCtx.scale(tileCanvas.width / cw, tileCanvas.height / ch);
          drawTiles(tileCtx);
          try {
            inMapSpace(() => ctx.drawImage(tileCanvas, 0, 0, cw, ch));
          } catch (e) {
            // CORS (canvas "sujo") ou falha ao codificar o fundo: o mapa segue em fundo técnico, com todos os vetores
            console.warn('[PrintExportMapPainter] Fundo raster do mapa dispensado no PDF:', e);
            ctx.rasterBlocked = true;
          }
        } else {
          inMapSpace(() => drawTiles(ctx));
        }
      }

      // 2. Feições pela vista do mapa: o mesmo desenho da tela (PrintMapRenderer), em px CSS escalados
      if (item.type === 'map') {
        const state = composer.vectorStateFor(item, map, { forExport: true });
        if (state) {
          inMapSpace(() => PrintMapRenderer.draw(ctx, {
            ...state,
            pxPerMm: PrintCanvasEngine.BASE_PX_PER_MM,
            project: (ll) => map.latLngToContainerPoint(ll)
          }));
        }
      }

      // 3. Se for Inset Map, desenha o Retângulo de Abrangência (Extent Box) do mapa principal
      if (item.type === 'inset_map') {
        inMapSpace(() => this.drawInsetMapExtentBox(ctx, map, composer, 2 / s));
      }
    }

    ctx.restore();

    // Moldura do mapa: 0,25 mm físicos, consistente em 150 DPI e 300 DPI
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(0.75, 0.25 * scaleFactor);
    ctx.strokeRect(x, y, w, h);

    // Grade Cartográfica Real (Cruzetas e Rótulos)
    if (item.showGrid && map) {
      this.drawMapGraticule(ctx, item, map, x, y, w, h, scaleFactor);
    }
  }

  /**
   * Desenha o Retângulo de Abrangência no Inset Map, em px CSS do contêiner do mapa
   * (o chamador já posicionou e girou o contexto); `lineWidth` na mesma unidade.
   */
  static drawInsetMapExtentBox(ctx, insetMap, composer, lineWidth = 2) {
    const mainMapItem = composer.items.find(i => i.type === 'map');
    if (!mainMapItem) return;
    const mainMap = composer.leafletMaps.get(mainMapItem.id);
    if (!mainMap) return;

    const b = PrintItemsManager.mapFrameBounds(mainMap);
    const nw = insetMap.latLngToContainerPoint([b.getNorth(), b.getWest()]);
    const se = insetMap.latLngToContainerPoint([b.getSouth(), b.getEast()]);

    // Mesmo critério da tela: área pequena demais vira um ponto no centro
    const locator = PrintItemsManager.insetLocator(nw, se);

    ctx.save();
    ctx.strokeStyle = '#ff2244';
    ctx.lineWidth = lineWidth;
    if (locator.type === 'rect') {
      ctx.fillStyle = 'rgba(255, 34, 68, 0.25)';
      ctx.fillRect(locator.x, locator.y, locator.w, locator.h);
      ctx.strokeRect(locator.x, locator.y, locator.w, locator.h);
    } else {
      ctx.fillStyle = 'rgba(255, 34, 68, 0.85)';
      ctx.beginPath();
      ctx.arc(locator.x, locator.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Desenha a Grade Cartográfica Real (Cruzetas e Rótulos Perimetrais)
   */
  static drawMapGraticule(ctx, item, map, x, y, w, h, scaleFactor) {
    const b = PrintItemsManager.mapFrameBounds(map);
    const { xs, ys } = PrintItemsManager.graticuleModel(
      { north: b.getNorth(), south: b.getSouth(), west: b.getWest(), east: b.getEast() },
      item.gridType || 'dms'
    );
    const mm = scaleFactor;
    const tick = 1.8 * mm;
    const cross = 1.5 * mm;
    const fontSize = Math.max(6, Math.round(1.9 * mm));

    const format = item.gridFormat || 'crosses';
    const labelRot = item.gridLabelRot || 'vertical';

    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(1, 0.25 * mm);
    ctx.beginPath();

    // 1. Linhas contínuas (quando format === 'lines')
    if (format === 'lines') {
      xs.forEach(gx => {
        const px = x + gx.f * w;
        ctx.moveTo(px, y); ctx.lineTo(px, y + h);
      });
      ys.forEach(gy => {
        const py = y + gy.f * h;
        ctx.moveTo(x, py); ctx.lineTo(x + w, py);
      });
    }

    // 2. Ticks nas bordas (sempre presentes para precisão cartográfica)
    xs.forEach(gx => {
      const px = x + gx.f * w;
      ctx.moveTo(px, y); ctx.lineTo(px, y + tick);
      ctx.moveTo(px, y + h); ctx.lineTo(px, y + h - tick);
    });
    ys.forEach(gy => {
      const py = y + gy.f * h;
      ctx.moveTo(x, py); ctx.lineTo(x + tick, py);
      ctx.moveTo(x + w, py); ctx.lineTo(x + w - tick, py);
    });

    // 3. Cruzetas nos cruzamentos (quando format === 'crosses')
    if (format === 'crosses') {
      xs.forEach(gx => ys.forEach(gy => {
        const cx = x + gx.f * w;
        const cy = y + gy.f * h;
        ctx.moveTo(cx - cross, cy); ctx.lineTo(cx + cross, cy);
        ctx.moveTo(cx, cy - cross); ctx.lineTo(cx, cy + cross);
      }));
    }
    ctx.stroke();

    // Rótulo com fundo branco, centrado em (cx, cy), opcionalmente girado
    ctx.font = `bold ${fontSize}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = (text, cx, cy, angle = 0) => {
      const tw = ctx.measureText(text).width + fontSize * 0.5;
      const th = fontSize * 1.25;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(-tw / 2, -th / 2, tw, th);
      ctx.fillStyle = '#111111';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    const gap = tick + fontSize * 0.75;
    xs.forEach(gx => {
      const px = x + gx.f * w;
      label(gx.label, px, y + gap);
      label(gx.label, px, y + h - gap);
    });
    ys.forEach(gy => {
      const py = y + gy.f * h;
      const angleL = labelRot === 'horizontal' ? 0 : -Math.PI / 2;
      const angleR = labelRot === 'horizontal' ? 0 : Math.PI / 2;
      label(gy.label, x + gap, py, angleL);
      label(gy.label, x + w - gap, py, angleR);
    });
    ctx.restore();
  }
}
