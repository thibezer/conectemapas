/* ==========================================================================
   ConecteMapas - PrintExportTextPainter
   Responsabilidade Única: quebra de linhas, traçado de retângulo arredondado,
   justificação unificada de texto, bloco de notas técnicas e rótulos livres.
   ========================================================================== */

import { PrintItemsManager } from './PrintItemsManager.js';
import { PrintCanvasEngine } from './PrintCanvasEngine.js';
import { PrintTitleBlockRenderer } from './PrintTitleBlockRenderer.js';

export class PrintExportTextPainter {
  /**
   * Quebra linhas de um texto para caber dentro de maxWidth usando a métrica da fonte ativa em ctx
   */
  static wrapTextLines(ctx, text, maxWidth) {
    const paragraphs = String(text ?? '').split('\n');
    if (!(maxWidth > 0) || typeof ctx?.measureText !== 'function') return paragraphs;
    const out = [];
    for (const para of paragraphs) {
      if (!para) {
        out.push('');
        continue;
      }
      const words = para.split(/\s+/);
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          out.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out : [''];
  }

  /**
   * Desenha uma linha justificada distribuindo espaço entre palavras.
   * Retorna false quando não foi possível justificar (1 palavra ou sem measureText).
   */
  static drawJustifiedLine(ctx, line, x, y, maxWidth) {
    const words = String(line ?? '').trim().split(/\s+/).filter(Boolean);
    if (words.length <= 1 || typeof ctx?.measureText !== 'function') {
      ctx.textAlign = 'left';
      ctx.fillText(line, x, y);
      return false;
    }
    const wordsW = words.reduce((s, word) => s + ctx.measureText(word).width, 0);
    const spaceW = (maxWidth - wordsW) / (words.length - 1);
    if (!Number.isFinite(spaceW) || spaceW <= 0) {
      ctx.textAlign = 'left';
      ctx.fillText(line, x, y);
      return false;
    }
    ctx.textAlign = 'left';
    let wx = x;
    for (const word of words) {
      ctx.fillText(word, wx, y);
      wx += ctx.measureText(word).width + spaceW;
    }
    return true;
  }

  /**
   * Traça retângulo (arredondado quando radius > 0) sem depender de ctx.roundRect
   */
  static _roundedRectPath(ctx, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    if (r <= 0 || typeof ctx.moveTo !== 'function' || typeof ctx.quadraticCurveTo !== 'function') {
      if (typeof ctx.rect === 'function') ctx.rect(x, y, w, h);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    if (typeof ctx.closePath === 'function') ctx.closePath();
  }

  /**
   * Bloco de Notas Técnicas / Texto Livre. As medidas seguem a tela (.cm-item-text-block):
   * o tamanho do texto é em px de tela a 100% (1 mm = 3,78 px), multiplicado por k.
   */
  static drawTextBlockItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    if (typeof composer === 'number') {
      scaleFactor = composer;
      composer = null;
    }
    const k = scaleFactor / PrintCanvasEngine.BASE_PX_PER_MM;
    const fs = (Number(item.fontSize) || 7.5) * k;
    const evalAtlas = (t) => ((composer?.atlas?.isActive ? composer.atlas.isActive() : composer?.atlas?.enabled) ? composer.atlas.evaluateExpressions(t) : t);
    const hasCustomStroke = item.strokeWidth != null && item.strokeWidth !== '';
    const border = item.showBorder === false ? 0 : (hasCustomStroke ? (Number(item.strokeWidth) || 0) : 1.5) * k;

    ctx.save();
    ctx.fillStyle = item.fillColor
      ? PrintItemsManager.sanitizeColor(item.fillColor, 'rgba(255, 255, 255, 0.98)')
      : 'rgba(255, 255, 255, 0.98)';
    ctx.fillRect(x, y, w, h);
    if (border > 0) {
      ctx.strokeStyle = item.strokeColor
        ? PrintItemsManager.sanitizeColor(item.strokeColor, '#334155')
        : '#334155';
      ctx.lineWidth = border;
      ctx.strokeRect(x + border / 2, y + border / 2, w - border, h - border);
    }

    if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
      ctx.beginPath();
      ctx.rect(x + border, y + border, w - border * 2, h - border * 2);
      ctx.clip();
    }

    const left = x + border + 6 * k;
    const textW = Math.max(10, w - (border + 6 * k) * 2);
    const top = y + border + 4 * k;
    const bottom = y + h - border - 4 * k;
    const family = PrintItemsManager.fontStack(item);
    const showTitle = item.showTitle !== false;
    let first = top;

    if (showTitle) {
      const titleH = fs * 1.15;
      const hdrColor = item.headerColor ? PrintItemsManager.sanitizeColor(item.headerColor, '#111827') : '#111827';
      ctx.fillStyle = hdrColor;
      ctx.font = `bold ${fs}px ${family}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const titleText = evalAtlas(item.title || PrintItemsManager.TEXT_BLOCK_DEFAULT_TITLE);
      ctx.fillText(PrintTitleBlockRenderer.fit(ctx, titleText, textW), left, top + titleH / 2);
      const ruleY = top + titleH + 2 * k;
      ctx.strokeStyle = hdrColor;
      ctx.lineWidth = k;
      ctx.beginPath();
      ctx.moveTo(left, ruleY + k / 2);
      ctx.lineTo(left + textW, ruleY + k / 2);
      ctx.stroke();
      first = ruleY + k + 3 * k;
    }

    const cols = Number(item.columns) === 2 ? 2 : 1;
    const gap = cols > 1 ? 10 * k : 0;
    const colW = (textW - gap * (cols - 1)) / cols;
    const align = ['left', 'center', 'right', 'justify'].includes(item.textAlign) ? item.textAlign : 'left';
    const lineStep = fs * 1.35;
    ctx.fillStyle = item.textColor ? PrintItemsManager.sanitizeColor(item.textColor, '#1f2937') : '#1f2937';
    ctx.font = `${fs}px ${family}`;
    ctx.textBaseline = 'middle';
    const rawBody = evalAtlas(item.text || PrintItemsManager.TEXT_BLOCK_DEFAULT_TEXT);
    const wrappedEntries = [];
    for (const para of String(rawBody ?? '').split('\n')) {
      const pLines = this.wrapTextLines(ctx, para, colW);
      pLines.forEach((t, idx) => wrappedEntries.push({ text: t, isLastInPara: idx === pLines.length - 1 }));
    }
    const capPerCol = Math.max(1, Math.floor((bottom - first) / lineStep));
    const totalCap = capPerCol * cols;

    wrappedEntries.slice(0, totalCap).forEach((entry, i) => {
      const colIdx = Math.floor(i / capPerCol);
      const rowIdx = i % capPerCol;
      const cx0 = left + colIdx * (colW + gap);
      const cy = first + rowIdx * lineStep + lineStep / 2;
      const cut = wrappedEntries.length > totalCap && i === totalCap - 1;
      const drawLine = cut ? PrintTitleBlockRenderer.fit(ctx, `${entry.text} …`, colW) : entry.text;
      if (align === 'center') {
        ctx.textAlign = 'center';
        ctx.fillText(drawLine, cx0 + colW / 2, cy);
      } else if (align === 'right') {
        ctx.textAlign = 'right';
        ctx.fillText(drawLine, cx0 + colW, cy);
      } else if (align === 'justify' && !entry.isLastInPara && !cut) {
        this.drawJustifiedLine(ctx, drawLine, cx0, cy, colW);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(drawLine, cx0, cy);
      }
    });
    ctx.restore();
  }

  /**
   * Rótulo de Texto Livre / Título Customizado. Mesmas regras da tela (.cm-item-label-box).
   */
  static drawLabelItem(ctx, item, x, y, w, h, composer, scaleFactor) {
    if (typeof composer === 'number') {
      scaleFactor = composer;
      composer = null;
    }
    const k = scaleFactor / PrintCanvasEngine.BASE_PX_PER_MM;
    const radius = Math.max(0, (Number(item.borderRadius) || 0) * k);

    ctx.save();
    const rot = Number(item.rotation) || 0;
    if (rot) {
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.translate(-(x + w / 2), -(y + h / 2));
    }
    if (item.fillColor) {
      ctx.fillStyle = PrintItemsManager.sanitizeColor(item.fillColor, 'transparent');
      if (radius > 0 && typeof ctx.beginPath === 'function' && typeof ctx.fill === 'function') {
        ctx.beginPath();
        this._roundedRectPath(ctx, x, y, w, h, radius);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, w, h);
      }
    }
    const strokeW = (Number(item.strokeWidth) || 0) * k;
    if (strokeW > 0) {
      ctx.strokeStyle = PrintItemsManager.sanitizeColor(item.strokeColor, '#000000');
      ctx.lineWidth = strokeW;
      if (radius > 0 && typeof ctx.beginPath === 'function' && typeof ctx.stroke === 'function') {
        ctx.beginPath();
        this._roundedRectPath(ctx, x + strokeW / 2, y + strokeW / 2, w - strokeW, h - strokeW, Math.max(0, radius - strokeW / 2));
        ctx.stroke();
      } else {
        ctx.strokeRect(x + strokeW / 2, y + strokeW / 2, w - strokeW, h - strokeW);
      }
    }
    if (typeof ctx.beginPath === 'function' && typeof ctx.clip === 'function') {
      ctx.beginPath();
      this._roundedRectPath(ctx, x, y, w, h, radius);
      ctx.clip();
    }
    const fontSize = (Number(item.fontSize) || 10) * k;
    const style = item.fontStyle === 'italic' ? 'italic ' : '';
    const weight = item.fontWeight === 'normal' ? 'normal' : 'bold';
    ctx.font = `${style}${weight} ${fontSize}px ${PrintItemsManager.fontStack(item)}`;
    ctx.fillStyle = PrintItemsManager.sanitizeColor(item.textColor, '#000000');
    const align = ['left', 'right', 'justify'].includes(item.textAlign) ? item.textAlign : 'center';
    const justify = align === 'justify';
    ctx.textAlign = justify ? 'left' : align;
    ctx.textBaseline = 'middle';
    const pad = 3 * k;
    const textX = align === 'center' ? x + w / 2 : (align === 'right' ? x + w - pad : x + pad);
    const rawBase = item.text || PrintItemsManager.LABEL_DEFAULT_TEXT;
    const rawEval = (composer?.atlas?.isActive ? composer.atlas.isActive() : composer?.atlas?.enabled) ? composer.atlas.evaluateExpressions(rawBase) : rawBase;
    const evaluatedText = item.textTransform === 'uppercase'
      ? rawEval.toUpperCase()
      : (item.textTransform === 'lowercase' ? rawEval.toLowerCase() : rawEval);
    const lineW = Math.max(10, w - pad * 2);
    const lastInPara = new Set();
    const lines = [];
    for (const para of String(evaluatedText ?? '').split('\n')) {
      this.wrapTextLines(ctx, para, lineW).forEach(t => lines.push(t));
      lastInPara.add(lines.length - 1);
    }
    const lineStep = fontSize * 1.25;
    const vAlign = item.verticalAlign === 'top' ? 'top' : (item.verticalAlign === 'bottom' ? 'bottom' : 'middle');
    const startY = vAlign === 'top'
      ? y + pad + lineStep / 2
      : (vAlign === 'bottom' ? y + h - pad - (lines.length - 0.5) * lineStep : y + h / 2 - ((lines.length - 1) * lineStep) / 2);
    const ls = (Number(item.letterSpacing) || 0) * k;

    lines.forEach((line, idx) => {
      const ly = startY + idx * lineStep;
      if (justify && ls <= 0 && !lastInPara.has(idx)) {
        this.drawJustifiedLine(ctx, line, textX, ly, lineW);
        return;
      }
      if (ls > 0 && line.length > 1) {
        const chars = Array.from(line);
        const totalW = chars.reduce((s, ch) => s + ctx.measureText(ch).width, 0) + ls * (chars.length - 1);
        let cx = align === 'center' ? textX - totalW / 2 : (align === 'right' ? textX - totalW : textX);
        ctx.textAlign = 'left';
        chars.forEach(ch => {
          ctx.fillText(ch, cx, ly);
          cx += ctx.measureText(ch).width + ls;
        });
        ctx.textAlign = justify ? 'left' : align;
      } else {
        ctx.fillText(line, textX, ly);
      }
    });
    ctx.restore();
  }
}
